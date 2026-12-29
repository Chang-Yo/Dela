import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { readdir, readFile, rm, rmdir } from 'node:fs/promises';
import { basename, join, win32 } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  CHAT_IMAGE_MAX_BYTES,
  CHAT_DOCUMENT_MAX_BYTES,
  CHAT_TEXT_ATTACHMENT_MAX_BYTES,
  chatFileKind,
} from '../protocol/chat-input';
import type { ChatMediaView } from '../protocol/agent';
import { SNIFF_BYTES } from '../protocol/files';
import { readDisabledTools } from '../capabilities/tools';
import { hostPorts } from '../ports';

const attachments = new Map<
  string,
  { name: string; path: string; kind: 'text' | 'document'; size: number }
>();

function assertDocumentTool(): void {
  if (readDisabledTools().has('read_document'))
    throw new Error('请先在 设置 › 内置能力 › 文档 配置 MinerU Token');
}

function mediaDir(): string {
  const dir = join(hostPorts().paths.userData(), 'chat-media');
  mkdirSync(dir, { recursive: true });
  return dir;
}

function safeExtension(name: string): string {
  return (/\.[A-Za-z0-9]+$/.exec(name)?.[0] ?? '').toLowerCase();
}

function readHead(path: string, size: number): Buffer {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(size, SNIFF_BYTES));
    return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0));
  } finally {
    closeSync(fd);
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

export function stageChatMedia(name: string, bytes: Buffer): ChatMediaView {
  const kind = chatFileKind(name, bytes);
  if (kind === 'image') {
    if (bytes.length > CHAT_IMAGE_MAX_BYTES) throw new Error('图片超过 5 MB 上限');
    const id = randomUUID();
    writeFileSync(join(mediaDir(), id + safeExtension(name)), bytes);
    return {
      id,
      name,
      size: bytes.length,
      kind: 'image',
      previewUrl: hostPorts().imageCodec.previewDataUrl(bytes),
    };
  }
  if (kind === 'document') {
    assertDocumentTool();
    if (bytes.length > CHAT_DOCUMENT_MAX_BYTES) throw new Error('文档附件超过 128 MiB 上限');
  } else if (bytes.length > CHAT_TEXT_ATTACHMENT_MAX_BYTES)
    throw new Error('文本附件超过 1 MB 上限');
  const id = randomUUID();
  const directory = join(mediaDir(), id);
  const leaf =
    win32
      .basename(name)
      .replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')
      .replace(/[. ]+$/u, '') || '附件';
  const filename = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(leaf) ? '_' + leaf : leaf;
  mkdirSync(directory);
  const path = join(directory, filename);
  writeFileSync(path, bytes);
  attachments.set(id, { name, path, kind, size: bytes.length });
  return { id, name, size: bytes.length, kind: 'attachment', previewUrl: null };
}

export function stageChatAttachmentPath(path: string): ChatMediaView {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error('请选择文件');
  const name = basename(path);
  const kind = chatFileKind(name, readHead(path, stat.size), stat.size > SNIFF_BYTES);
  const limit =
    kind === 'image'
      ? CHAT_IMAGE_MAX_BYTES
      : kind === 'text'
        ? CHAT_TEXT_ATTACHMENT_MAX_BYTES
        : CHAT_DOCUMENT_MAX_BYTES;
  if (stat.size > limit) throw new Error(`“${name}”超过 ${limit / 1024 / 1024} MiB 上限`);
  if (kind === 'image') {
    return stageChatMedia(name, readFileSync(path));
  }
  if (kind === 'document') assertDocumentTool();
  const id = randomUUID();
  attachments.set(id, { name, path, kind, size: stat.size });
  return { id, name, size: stat.size, kind: 'attachment', previewUrl: null };
}

export function stageChatMediaFiles(paths: readonly string[]): ChatMediaView[] {
  const picked: ChatMediaView[] = [];
  try {
    for (const path of paths) picked.push(stageChatAttachmentPath(path));
    return picked;
  } catch (error) {
    releaseChatMedia(picked.map(({ id }) => id));
    throw error;
  }
}

function chatMediaPath(id: string): string | undefined {
  if (!isUuid(id)) return;
  const directory = mediaDir();
  const file = readdirSync(directory, { withFileTypes: true }).find(
    (entry) => entry.isFile() && (entry.name === id || entry.name.startsWith(id + '.')),
  );
  return file && join(directory, file.name);
}

export function readChatMediaBytes(id: string): Buffer {
  if (!isUuid(id)) throw new Error('文件引用无效');
  const path = chatMediaPath(id);
  if (path) return readFileSync(path);
  throw new Error('文件不存在或已过期，请重新添加');
}

export function readChatAttachment(id: string) {
  const attachment = attachments.get(id);
  if (!attachment) throw new Error('附件不存在或已发送，请重新添加');
  if (attachment.kind === 'document') assertDocumentTool();
  return attachment;
}

export function chatAttachmentView(id: string): ChatMediaView {
  const attachment = readChatAttachment(id);
  const size = attachment.size;
  return { id, name: attachment.name, size, kind: 'attachment', previewUrl: null };
}

export function readChatMediaPreview(id: string): string | null {
  if (!isUuid(id)) return null;
  const path = chatMediaPath(id);
  return path ? hostPorts().imageCodec.previewDataUrl(path) : null;
}

function removeCachedMedia(entry: import('node:fs').Dirent) {
  const path = join(mediaDir(), entry.name);
  if (entry.isDirectory() && isUuid(entry.name)) {
    for (const leaf of readdirSync(path)) rmSync(join(path, leaf));
    rmdirSync(path);
  } else {
    rmSync(path);
  }
}

export function releaseChatMedia(ids: readonly string[]): void {
  for (const id of ids) {
    if (!isUuid(id)) continue;
    attachments.delete(id);
    for (const entry of readdirSync(mediaDir(), { withFileTypes: true })) {
      if (entry.name === id || entry.name.startsWith(id + '.')) removeCachedMedia(entry);
    }
  }
}

export function releaseChatAttachments(ids: readonly string[]): void {
  for (const id of ids) attachments.delete(id);
}

export function gcChatMedia(): void {
  const referenced = new Set<string>();
  const rows = hostPorts()
    .database()
    .prepare("SELECT file FROM sessions WHERE file != ''")
    .all() as {
    file: string;
  }[];
  for (const { file } of rows) {
    if (!existsSync(file)) continue;
    for (const [id] of readFileSync(file, 'utf8').matchAll(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
    ))
      referenced.add(id);
  }
  for (const entry of readdirSync(mediaDir(), { withFileTypes: true })) {
    const id = entry.name.slice(0, 36);
    if (!isUuid(id) || referenced.has(id)) continue;
    removeCachedMedia(entry);
  }
}

export async function gcChatMediaAsync(): Promise<void> {
  const referenced = new Set<string>();
  const rows = hostPorts()
    .database()
    .prepare("SELECT file FROM sessions WHERE file != ''")
    .all() as {
    file: string;
  }[];
  const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
  for (const { file } of rows) {
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    for (const [id] of text.matchAll(uuidPattern)) referenced.add(id);
  }
  const dir = mediaDir();
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const id = entry.name.slice(0, 36);
    if (!isUuid(id) || referenced.has(id) || attachments.has(id)) continue;
    const target = join(dir, entry.name);
    if (entry.isDirectory()) await rmdir(target, { recursive: true }).catch(() => {});
    else await rm(target, { force: true }).catch(() => {});
  }
}
