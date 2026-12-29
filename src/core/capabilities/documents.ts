// PDF 与 Office 上传到 MinerU 解析，结果按文件内容缓存在本机。
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, openAsBlob } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, sep } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';
import { fileTypeFromBlob } from 'file-type';
import { fromBufferPromise } from 'yauzl';
import { z } from 'zod';
import { toolFilePath } from '../agent/session-path';
import { CredentialDecryptionError, hostPorts, registerSecretLabel } from '../ports';
import { createLogger, protectSecret } from '../observability';
import { documentExtensions } from '../protocol/files';
import { fileAddressSchema, withResourceFile } from './resources';

const API = 'https://mineru.net/api/v4';
const TOKEN = 'mineru-token';
const FILE_BYTE_LIMIT = 200 * 1024 * 1024;
const TEXT_LIMIT = 20000;
const POLL_INTERVAL_MS = 3000;
const PARSE_TIMEOUT_MS = 15 * 60 * 1000;
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_HINT = '请在 设置 › 内置能力 › 文档 中配置 MinerU Token';
const docLog = createLogger('capability.doc');

registerSecretLabel(TOKEN, 'MinerU 凭据');

export function hasDocumentToken(): boolean {
  try {
    return hostPorts().secrets.read(TOKEN) !== null;
  } catch (error) {
    if (error instanceof CredentialDecryptionError) return false;
    throw error;
  }
}

/** 查询一个不存在的任务：有效 Token 得到「任务不存在」，无效得到 401；不提交任务，不耗额度。 */
export async function saveDocumentToken(token: string): Promise<void> {
  const trimmed = z.string().trim().min(1, '请粘贴 MinerU Token').max(4096).parse(token);
  await request(trimmed, '/extract/task/00000000-0000-0000-0000-000000000000', {}, true);
  hostPorts().secrets.write(TOKEN, trimmed);
}

export function removeDocumentToken(): void {
  hostPorts().secrets.remove(TOKEN);
}

const envelopeSchema = z.object({
  code: z.unknown(),
  msg: z.string().optional(),
  data: z.unknown().optional(),
});
const uploadSchema = z.object({ batch_id: z.string(), file_urls: z.array(z.string()).length(1) });
const resultSchema = z.object({
  extract_result: z
    .array(
      z.object({
        state: z.string(),
        full_zip_url: z.string().optional(),
        err_msg: z.string().optional(),
      }),
    )
    .length(1),
});

async function request(token: string, path: string, init: RequestInit = {}, forSettings = false) {
  const response = await hostPorts().network.fetch(API + path, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  if (response.status === 401)
    throw new Error(
      forSettings
        ? `MinerU Token 无效或已过期，${TOKEN_HINT}`
        : 'MinerU token invalid or expired. Update it in Settings.',
    );
  if (!response.ok)
    throw new Error(
      forSettings
        ? `MinerU 请求失败（HTTP ${response.status}）`
        : `MinerU request failed (HTTP ${response.status}).`,
    );
  return envelopeSchema.parse(await response.json());
}

async function mineru<T>(token: string, path: string, schema: z.ZodType<T>, init?: RequestInit) {
  const body = await request(token, path, init);
  if (body.code !== 0)
    throw new Error(`MinerU: ${body.msg ?? 'Request failed'} (${String(body.code)}).`);
  return schema.parse(body.data);
}

async function extract(
  token: string,
  file: Blob,
  name: string,
  ocr: boolean,
  signal?: AbortSignal,
) {
  const { batch_id, file_urls } = await mineru(token, '/file-urls/batch', uploadSchema, {
    method: 'POST',
    signal,
    body: JSON.stringify({
      files: [{ name, is_ocr: ocr }],
      model_version: 'vlm',
      language: 'ch',
      enable_formula: true,
      enable_table: true,
    }),
  });
  // 签名地址不接受 Content-Type；openAsBlob 的空类型不会带上这个头。
  const upload = await hostPorts().network.fetch(file_urls[0]!, {
    method: 'PUT',
    body: file,
    signal,
  });
  if (!upload.ok) throw new Error(`Upload to MinerU failed (HTTP ${upload.status}).`);
  const deadline = Date.now() + PARSE_TIMEOUT_MS;
  for (;;) {
    await delay(POLL_INTERVAL_MS, undefined, { signal });
    const [result] = (
      await mineru(token, `/extract-results/batch/${batch_id}`, resultSchema, { signal })
    ).extract_result;
    if (result!.state === 'done' && result!.full_zip_url) {
      const archive = await hostPorts().network.fetch(result!.full_zip_url, { signal });
      if (!archive.ok) throw new Error(`MinerU result download failed (HTTP ${archive.status}).`);
      return Buffer.from(await archive.arrayBuffer());
    }
    if (result!.state === 'failed')
      throw new Error(`MinerU parsing failed: ${result!.err_msg || 'Unknown error'}`);
    if (Date.now() > deadline) throw new Error('MinerU parsing timed out after 15 minutes.');
  }
}

/** 只取正文与 images/ 下的图片，其余中间文件与压缩包里的路径一概不落盘。 */
async function unpack(archive: Buffer, directory: string): Promise<string> {
  await rm(directory, { recursive: true, force: true });
  await mkdir(join(directory, 'images'), { recursive: true });
  const zip = await fromBufferPromise(archive, { lazyEntries: true });
  let markdown = '';
  for await (const entry of zip.eachEntry()) {
    const image = /^images\/([\w.-]+)$/.exec(entry.fileName)?.[1];
    if (entry.fileName !== 'full.md' && !image) continue;
    const data = await buffer(await zip.openReadStreamPromise(entry));
    if (image) await writeFile(join(directory, 'images', image), data);
    else markdown = data.toString('utf8');
  }
  return markdown;
}

async function extension(file: Blob, path: string): Promise<string> {
  const detected = (await fileTypeFromBlob(file))?.ext;
  if (detected && documentExtensions.includes(detected)) return detected;
  // 老版 Office 共用 CFB 容器，确认容器后才用后缀区分三种格式。
  const named = extname(path).slice(1).toLowerCase();
  if (detected === 'cfb' && ['doc', 'ppt', 'xls'].includes(named)) return named;
  throw new Error('Expected a PDF, Word, PowerPoint, or Excel file.');
}

async function parseCached(token: string, root: string, path: string, signal?: AbortSignal) {
  const startedAt = Date.now();
  const info = await stat(path);
  if (!info.isFile()) throw new Error('Expected a local file.');
  if (info.size > FILE_BYTE_LIMIT) throw new Error('MinerU limit: 200 MB.');
  const file = await openAsBlob(path);
  const ext = await extension(file, path);
  const upload = `document.${ext}`;
  const hash = createHash('sha256');
  for await (const chunk of file.stream()) hash.update(chunk);
  const directory = join(root, hash.digest('hex'));
  const content = join(directory, 'content.md');
  if (existsSync(content)) {
    docLog.info('document.parse', {
      durationMs: Date.now() - startedAt,
      data: { ext, sizeBytes: info.size, cacheHit: true, ocrRetry: false },
    });
    return directory;
  }
  const staging = `${directory}.${randomUUID()}`;
  let ocrRetry = false;
  try {
    let markdown = await unpack(await extract(token, file, upload, false, signal), staging);
    if (!markdown.trim()) {
      ocrRetry = true;
      markdown = await unpack(await extract(token, file, upload, true, signal), staging);
    }
    const linked = markdown.replaceAll('](images/', `](${directory}${sep}images${sep}`);
    await writeFile(join(staging, 'content.md'), linked);
    // 同一文件并发解析时先到者生效，后到者的结果丢弃。
    await rename(staging, directory).catch((error) => {
      if (!existsSync(content)) throw error;
    });
    docLog.info('document.parse', {
      durationMs: Date.now() - startedAt,
      data: { ext, sizeBytes: info.size, cacheHit: false, ocrRetry },
    });
    return directory;
  } catch (error) {
    docLog.error('document.parse.failed', {
      durationMs: Date.now() - startedAt,
      data: { ext, sizeBytes: info.size, ocrRetry },
      error,
    });
    throw error;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export const documentInputSchema = z
  .strictObject({
    path: z
      .string()
      .min(1)
      .max(32_767)
      .optional()
      .describe(
        'Local path, relative to the current working directory or absolute. Omit when using ref.',
      ),
    ref: fileAddressSchema.optional().describe('Existing file reference. Omit when using path.'),
    offset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Character offset from the previous nextOffset.'),
  })
  .refine(({ path, ref }) => (path === undefined) !== (ref === undefined), {
    message: 'Provide exactly one of path or ref.',
  });

export function createDocumentReader() {
  // 仅在当前会话续读时复用同一份解析结果，避免每页重新下载临时附件。
  const continuations = new Map<string, { title: string; directory: string }>();
  return async (input: unknown, cwd: string, signal?: AbortSignal) => {
    const { path, ref, offset = 0 } = documentInputSchema.parse(input);
    const token = hostPorts().secrets.read(TOKEN);
    if (!token)
      throw new Error(
        `Missing MinerU token. Configure it in Settings > Built-in Capabilities > Documents.`,
      );
    protectSecret(token);
    const root = join(hostPorts().paths.temp(), 'dela-documents');
    await mkdir(root, { recursive: true });
    for (const entry of await readdir(root)) {
      const path = join(root, entry);
      if (Date.now() - (await stat(path)).mtimeMs > CACHE_MAX_AGE_MS)
        await rm(path, { recursive: true, force: true });
    }
    const source = path !== undefined ? toolFilePath(path, cwd) : ref!;
    const key = JSON.stringify(source);
    let cached = offset > 0 ? continuations.get(key) : undefined;
    if (!cached || !existsSync(join(cached.directory, 'content.md'))) {
      continuations.delete(key);
      const parse = async (file: string) => ({
        title: basename(file),
        directory: await parseCached(token, root, file, signal),
      });
      cached =
        typeof source === 'string' ? await parse(source) : await withResourceFile(source, parse);
    }
    const { title, directory } = cached;
    const [markdown, images] = await Promise.all([
      readFile(join(directory, 'content.md'), 'utf8'),
      readdir(join(directory, 'images')),
    ]);
    const nextOffset = offset + TEXT_LIMIT < markdown.length ? offset + TEXT_LIMIT : null;
    if (nextOffset !== null) continuations.set(key, cached);
    const notes = [
      !markdown.trim() && 'No text extracted.',
      images.length > 0 &&
        `${images.length} images were extracted separately. Use read to inspect them.`,
      nextOffset !== null && `Continue with offset=${nextOffset}.`,
    ].filter(Boolean);
    return {
      title,
      text: markdown.slice(offset, offset + TEXT_LIMIT),
      totalCharacters: markdown.length,
      nextOffset,
      ...(notes.length ? { note: notes.join(' ') } : {}),
    };
  };
}
