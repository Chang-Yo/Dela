// 原地覆写保留文件权限和链接关系，正文沿用用户的换行符和 BOM。
import { closeSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { open, readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  SNIFF_BYTES,
  TEXT_FILE_MAX_BYTES,
  TEXT_FILE_MAX_MB,
  decodeTextContent,
  fileFormatOf,
  formatByName,
  type FileFormat,
} from '../../../core/protocol/files';

export const textRevision = (text: string) => createHash('sha256').update(text).digest('hex');

function readHead(path: string, size: number): Buffer {
  const buffer = Buffer.alloc(size);
  const fd = openSync(path, 'r');
  try {
    const read = readSync(fd, buffer, 0, size, 0);
    return buffer.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

async function readHeadAsync(path: string, size: number): Promise<Buffer> {
  const buffer = Buffer.alloc(size);
  const handle = await open(path, 'r');
  try {
    const { bytesRead } = await handle.read(buffer, 0, size, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export function localFileFormat(path: string): FileFormat {
  const named = formatByName(path);
  if (named) return named;
  const size = statSync(path).size;
  return fileFormatOf(path, readHead(path, Math.min(size, SNIFF_BYTES)), size > SNIFF_BYTES);
}

export async function localFileFormatAsync(path: string, size?: number): Promise<FileFormat> {
  const named = formatByName(path);
  if (named) return named;
  const bytes = size ?? (await stat(path)).size;
  return fileFormatOf(
    path,
    await readHeadAsync(path, Math.min(bytes, SNIFF_BYTES)),
    bytes > SNIFF_BYTES,
  );
}

export type LocalText =
  | {
      kind: 'text';
      format: 'markdown' | 'text';
      text: string;
      byteLength: number;
    }
  | { kind: 'binary' };

/** Markdown 也要过同一遍嗅探：扩展名对，内容不一定是 UTF-8。 */
export function readLocalText(path: string, format: 'markdown' | 'text'): LocalText {
  const size = statSync(path).size;
  if (size > TEXT_FILE_MAX_BYTES) return { kind: 'binary' };
  const bytes = readFileSync(path);
  if (bytes.length > TEXT_FILE_MAX_BYTES) return { kind: 'binary' };
  const text = decodeTextContent(bytes);
  if (text === null) return { kind: 'binary' };
  return {
    kind: 'text',
    format,
    text,
    byteLength: bytes.length,
  };
}

export async function readLocalTextAsync(
  path: string,
  format: 'markdown' | 'text',
  size?: number,
): Promise<LocalText> {
  const length = size ?? (await stat(path)).size;
  if (length > TEXT_FILE_MAX_BYTES) return { kind: 'binary' };
  const bytes = await readFile(path);
  if (bytes.length > TEXT_FILE_MAX_BYTES) return { kind: 'binary' };
  const text = decodeTextContent(bytes);
  if (text === null) return { kind: 'binary' };
  return {
    kind: 'text',
    format,
    text,
    byteLength: bytes.length,
  };
}

export function checkTextSaveSize(text: string): void {
  if (Buffer.byteLength(text, 'utf8') > TEXT_FILE_MAX_BYTES)
    throw new Error(`文件超过 ${TEXT_FILE_MAX_MB} MB，无法保存`);
}

export function writeLocalText(path: string, text: string, revision: string): string {
  if (statSync(path).size > TEXT_FILE_MAX_BYTES)
    throw new Error(`磁盘文件已超过 ${TEXT_FILE_MAX_MB} MB，无法覆盖。请另存草稿。`);
  checkTextSaveSize(text);
  const disk = readFileSync(path, 'utf8');
  if (textRevision(disk) !== revision)
    throw new Error('文件已在外部修改。你的草稿仍在，请另存或重新载入后编辑。');
  writeFileSync(path, text);
  return textRevision(text);
}

export async function writeLocalTextAsync(
  path: string,
  text: string,
  revision: string,
): Promise<string> {
  if ((await stat(path)).size > TEXT_FILE_MAX_BYTES)
    throw new Error(`磁盘文件已超过 ${TEXT_FILE_MAX_MB} MB，无法覆盖。请另存草稿。`);
  checkTextSaveSize(text);
  const disk = await readFile(path, 'utf8');
  if (textRevision(disk) !== revision)
    throw new Error('文件已在外部修改。你的草稿仍在，请另存或重新载入后编辑。');
  await writeFile(path, text);
  return textRevision(text);
}
