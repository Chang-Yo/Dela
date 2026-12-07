import { net, type Session, type WebContents } from 'electron';
import { createWriteStream } from 'node:fs';
import { open, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { createCampusLoginWindow, flushCampusSession, getCampusSession } from '../../campus';

const origin = 'https://pan.sjtu.edu.cn';
const loginUrl = `${origin}/user/v1/sign-in/sso-login-redirect/xpw8ou8y?auto_redirect=true&from=web&custom_state=4ycSqbzfqM9mPuzOKmvTUQ%25253D%25253D`;
const chunkSize = 4 * 1024 * 1024;
const object = z.record(z.string(), z.unknown());
const spaceSchema = z.object({
  accessToken: z.string(),
  libraryId: z.string(),
  spaceId: z.string(),
});
const fileSchema = z.object({
  name: z.string(),
  type: z.enum(['dir', 'file']),
  localModificationTime: z.string().nullish(),
  modificationTime: z.string().nullish(),
  creationTime: z.string().nullish(),
});
const uploadSchema = z.object({
  confirmKey: z.string(),
  domain: z.string(),
  path: z.string(),
  uploadId: z.string(),
  parts: z.record(z.string(), z.object({ headers: z.record(z.string(), z.string()) })),
});

export type PanFile = z.infer<typeof fileSchema>;
export type Pan = Awaited<ReturnType<typeof connectPan>>;

async function send(
  url: URL,
  signal: AbortSignal,
  options: {
    campus?: Session;
    method?: 'GET' | 'POST' | 'PUT';
    body?: Buffer;
    headers?: Record<string, string>;
    redirect?: boolean;
  } = {},
): Promise<{ bytes: Buffer; redirect?: URL }> {
  signal.throwIfAborted();
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('云盘传输地址无效');
  if (options.campus && !url.hostname.endsWith('.sjtu.edu.cn'))
    throw new Error('校园登录跳转超出交大域名');
  return new Promise((resolve, reject) => {
    const request = net.request({
      url: url.href,
      method: options.method ?? 'GET',
      session: options.campus,
      credentials: options.campus ? 'include' : 'omit',
      redirect: options.redirect ? 'manual' : 'error',
    });
    let settled = false;
    const finish = (error?: Error, data?: { bytes: Buffer; redirect?: URL }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      if (error) {
        reject(error);
        request.abort();
      } else resolve(data!);
    };
    const cancel = () => finish(new Error('已取消云盘操作'));
    const timer = setTimeout(() => finish(new Error('云盘传输超时，请重试')), 60000);
    signal.addEventListener('abort', cancel, { once: true });
    request.on('error', () => finish(new Error('云盘网络请求失败，请检查连接后重试')));
    request.on('redirect', (_status, _method, address) => {
      if (!options.redirect) return;
      finish(undefined, { bytes: Buffer.alloc(0), redirect: new URL(address) });
      request.abort();
    });
    request.on('response', (response) => {
      const status = response.statusCode;
      if (status < 200 || status >= 300) {
        finish(
          new Error(
            status === 401 || status === 403
              ? '云盘登录已失效，请重新操作并登录'
              : `云盘请求失败（HTTP ${status}）`,
            { cause: status },
          ),
        );
        return;
      }
      response.on('aborted', () => finish(new Error('云盘传输中断，请重试')));
      response.on('error', () => finish(new Error('云盘响应读取失败')));
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) finish(new Error('云盘接口响应过大'));
        else chunks.push(chunk);
      });
      response.on('end', () => finish(undefined, { bytes: Buffer.concat(chunks) }));
    });
    for (const [name, value] of Object.entries(options.headers ?? {}))
      request.setHeader(name, value);
    request.end(options.body);
  });
}

async function json(
  url: URL,
  campus: Session,
  signal: AbortSignal,
  method: 'GET' | 'POST' | 'PUT' = 'GET',
  body?: object,
) {
  const { bytes } = await send(url, signal, {
    campus,
    method,
    body: body ? Buffer.from(JSON.stringify(body)) : undefined,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
  });
  let result;
  try {
    result = object.parse(bytes.length ? JSON.parse(bytes.toString('utf8')) : {});
  } catch {
    throw new Error('云盘接口返回格式已变化，请更新 Dela');
  }
  if (result.status != null && Number(result.status) !== 0)
    throw new Error('云盘接口拒绝了这次操作');
  return result;
}

async function authorize(
  campus: Session,
  sender: WebContents,
  signal: AbortSignal,
  interactive: boolean,
) {
  let url = new URL(loginUrl);
  for (let hop = 0; hop < 12; hop++) {
    const result = await send(url, signal, { campus, redirect: true });
    if (!result.redirect) break;
    url = result.redirect;
    if (url.origin === origin && url.searchParams.has('code')) return url.searchParams.get('code')!;
  }
  signal.throwIfAborted();
  if (!interactive) throw new Error('校园登录已失效，请手动拉取并登录云盘');
  return new Promise<string>((resolve, reject) => {
    const window = createCampusLoginWindow(sender, '连接交大云盘');
    let done = false;
    const finish = (code?: string) => {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', cancel);
      if (code) resolve(code);
      else reject(new Error('未完成云盘登录'));
      window.destroy();
    };
    const cancel = () => finish();
    signal.addEventListener('abort', cancel, { once: true });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const navigate = (event: Electron.Event, address: string) => {
      const target = new URL(address);
      if (target.protocol !== 'https:' || !target.hostname.endsWith('.sjtu.edu.cn')) {
        event.preventDefault();
        finish();
        return;
      }
      const code = target.searchParams.get('code');
      if (target.origin === origin && code) {
        event.preventDefault();
        finish(code);
      }
    };
    window.webContents.on('will-navigate', navigate);
    window.webContents.on('will-redirect', (event, address, _inPlace, mainFrame) => {
      if (mainFrame) navigate(event, address);
    });
    window.on('closed', () => {
      if (!done) {
        done = true;
        signal.removeEventListener('abort', cancel);
        reject(new Error('未完成云盘登录'));
      }
    });
    void window.loadURL(loginUrl).catch(() => {
      if (!done) finish();
    });
  });
}

export async function connectPan(sender: WebContents, signal: AbortSignal, interactive = true) {
  const campus = await getCampusSession();
  const code = await authorize(campus, sender, signal, interactive);
  const verify = new URL('/user/v1/sign-in/verify-account-login/xpw8ou8y', origin);
  verify.search = new URLSearchParams({
    device_id: 'Chrome 116.0.0.0',
    type: 'sso',
    credential: code,
  }).toString();
  const login = z
    .object({ userToken: z.string() })
    .parse(await json(verify, campus, signal, 'POST'));
  const personal = new URL('/user/v1/space/1/personal', origin);
  personal.searchParams.set('user_token', login.userToken);
  const space = spaceSchema.parse(await json(personal, campus, signal, 'POST'));
  await flushCampusSession();
  const urlFor = (kind: 'directory' | 'file', path: string, query: Record<string, string> = {}) => {
    const url = new URL(
      `/api/v1/${kind}/${encodeURIComponent(space.libraryId)}/${encodeURIComponent(space.spaceId)}/${path.split('/').map(encodeURIComponent).join('/')}`,
      origin,
    );
    url.search = new URLSearchParams({ ...query, access_token: space.accessToken }).toString();
    return url;
  };
  const info = async (path: string) => {
    try {
      return fileSchema.parse(await json(urlFor('directory', path, { info: '' }), campus, signal));
    } catch (error) {
      if (error instanceof Error && error.cause === 404) return null;
      throw error;
    }
  };
  return {
    spaceKey: `${space.libraryId}/${space.spaceId}`,
    info,
    async list(path: string) {
      const files: PanFile[] = [];
      for (let page = 1; ; page++) {
        const result = z
          .object({ contents: z.array(fileSchema), totalNum: z.coerce.number().optional() })
          .parse(
            await json(
              urlFor('directory', path, {
                page: String(page),
                page_size: '200',
                order_by: 'name',
                order_by_type: 'asc',
              }),
              campus,
              signal,
            ),
          );
        files.push(...result.contents);
        if (
          result.contents.length < 200 ||
          (result.totalNum !== undefined && files.length >= result.totalNum)
        )
          return files;
      }
    },
    async mkdir(path: string) {
      try {
        await json(
          urlFor('directory', path, { conflict_resolution_strategy: 'ask' }),
          campus,
          signal,
          'PUT',
        );
      } catch (error) {
        if (!(error instanceof Error && error.cause === 409 && (await info(path))?.type === 'dir'))
          throw error;
      }
    },
    async readJson(path: string) {
      let result = await send(urlFor('file', path), signal, { campus, redirect: true });
      if (result.redirect) result = await send(result.redirect, signal);
      try {
        return JSON.parse(result.bytes.toString('utf8')) as unknown;
      } catch {
        throw new Error('云盘项目登记文件无法读取');
      }
    },
    async download(path: string, destination: string) {
      const result = await send(urlFor('file', path), signal, {
        campus,
        redirect: true,
      });
      const hash = createHash('sha256');
      if (!result.redirect) {
        await writeFile(destination, result.bytes, { flag: 'wx' });
        return hash.update(result.bytes).digest('hex');
      }
      if (
        result.redirect.protocol !== 'https:' ||
        result.redirect.username ||
        result.redirect.password
      )
        throw new Error('下载地址无效');
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(1800000)]);
      try {
        const response = await net.fetch(result.redirect.href, {
          credentials: 'omit',
          redirect: 'error',
          signal: timeout,
        });
        if (!response.ok || !response.body) throw new Error();
        const hashing = new Transform({
          transform(chunk: Buffer, _encoding, next) {
            hash.update(chunk);
            next(null, chunk);
          },
        });
        await pipeline(
          Readable.fromWeb(response.body as ReadableStream),
          hashing,
          createWriteStream(destination, { flags: 'wx' }),
          { signal: timeout },
        );
        return hash.digest('hex');
      } catch {
        throw new Error('文件下载失败或已取消，请重试');
      }
    },
    async upload(path: string, source: string | Buffer, expectedHash: string, overwrite = false) {
      const handle = typeof source === 'string' ? await open(source, 'r') : null;
      try {
        const stats = await handle?.stat();
        const size = stats ? stats.size : (source as Buffer).length;
        const count = Math.max(1, Math.ceil(size / chunkSize));
        const strategy = overwrite ? 'overwrite' : 'ask';
        let upload = uploadSchema.parse(
          await json(
            urlFor('file', path, { multipart: '', conflict_resolution_strategy: strategy }),
            campus,
            signal,
            'POST',
            { partNumberRange: Array.from({ length: Math.min(50, count) }, (_, i) => i + 1) },
          ),
        );
        const hash = createHash('sha256');
        for (let part = 1; part <= count; part++) {
          signal.throwIfAborted();
          if (part > 1 && (part - 1) % 50 === 0) {
            upload = uploadSchema.parse({
              ...upload,
              ...(await json(
                urlFor('file', upload.confirmKey, { renew: '' }),
                campus,
                signal,
                'POST',
                {
                  partNumberRange: Array.from(
                    { length: Math.min(50, count - part + 1) },
                    (_, i) => part + i,
                  ),
                },
              )),
            });
          }
          const length = Math.min(chunkSize, size - (part - 1) * chunkSize);
          const bytes = handle
            ? Buffer.alloc(length)
            : (source as Buffer).subarray((part - 1) * chunkSize, part * chunkSize);
          if (handle) {
            let read = 0;
            while (read < length) {
              const result = await handle.read(
                bytes,
                read,
                length - read,
                (part - 1) * chunkSize + read,
              );
              if (!result.bytesRead) throw new Error('上传期间本地文件发生变化，请重试');
              read += result.bytesRead;
            }
          }
          hash.update(bytes);
          const signed = upload.parts[String(part)];
          if (!signed) throw new Error('云盘缺少分块上传凭据');
          const headers = Object.fromEntries(
            Object.entries(signed.headers).filter(
              ([name]) =>
                !['host', 'content-length', 'cookie', 'cookie2', 'proxy-authorization'].includes(
                  name.toLowerCase(),
                ),
            ),
          );
          const url = new URL(`https://${upload.domain}${upload.path}`);
          url.search = new URLSearchParams({
            uploadId: upload.uploadId,
            partNumber: String(part),
          }).toString();
          await send(url, signal, { method: 'PUT', body: bytes, headers });
        }
        if (hash.digest('hex') !== expectedHash)
          throw new Error('上传期间本地文件发生变化，未提交本次上传');
        await json(
          urlFor('file', upload.confirmKey, {
            confirm: '',
            conflict_resolution_strategy: strategy,
          }),
          campus,
          signal,
          'POST',
          stats ? { localModificationTime: stats.mtime.toISOString() } : undefined,
        );
      } finally {
        await handle?.close();
      }
    },
  };
}
