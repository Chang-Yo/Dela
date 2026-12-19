// 本地文件的读与写：工作区、Agent 资源读取都从这里拿字节与格式，分类规则在 core/protocol/files。
// 写入的唯一承诺是「用户改了什么就只改什么」：不改换行符、不改 BOM、不换掉文件本身
// （原地覆写保住可执行位、硬链接与符号链接指向；先写临时文件再 rename 会把它们全丢掉）。
import { closeSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  SNIFF_BYTES,
  TEXT_EDIT_MAX_BYTES,
  TEXT_PREVIEW_MAX_BYTES,
  fileFormatOf,
  formatByName,
  isLargeText,
  isTextContent,
  type FileFormat,
} from '../../../core/protocol/files';

export const textRevision = (text: string) => createHash('sha256').update(text).digest('hex');
const EDIT_LIMIT_MB = Math.round(TEXT_EDIT_MAX_BYTES / 1024 / 1024);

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

export function localFileFormat(path: string): FileFormat {
  const named = formatByName(path);
  if (named) return named;
  const size = statSync(path).size;
  return fileFormatOf(path, readHead(path, Math.min(size, SNIFF_BYTES)), size > SNIFF_BYTES);
}

export type LocalText =
  | {
      kind: 'text';
      format: 'markdown' | 'text';
      text: string;
      readOnly: boolean;
      large: boolean;
    }
  | { kind: 'binary' };

/** Markdown 也要过同一遍嗅探：扩展名对，内容不一定是 UTF-8。 */
export function readLocalText(path: string, format: 'markdown' | 'text'): LocalText {
  const size = statSync(path).size;
  if (size > TEXT_PREVIEW_MAX_BYTES) return { kind: 'binary' };
  const bytes = readFileSync(path);
  if (!isTextContent(bytes)) return { kind: 'binary' };
  return {
    kind: 'text',
    format,
    text: bytes.toString('utf8'),
    readOnly: size > TEXT_EDIT_MAX_BYTES,
    large: isLargeText(bytes),
  };
}

export function writeLocalText(path: string, text: string, revision: string): string {
  if (statSync(path).size > TEXT_EDIT_MAX_BYTES)
    throw new Error(`文件超过 ${EDIT_LIMIT_MB} MB，只能只读查看`);
  if (Buffer.byteLength(text, 'utf8') > TEXT_EDIT_MAX_BYTES)
    throw new Error(`文件超过 ${EDIT_LIMIT_MB} MB，无法保存`);
  const disk = readFileSync(path, 'utf8');
  if (textRevision(disk) !== revision)
    throw new Error('文件已在外部修改。你的草稿仍在，请另存或重新载入后编辑。');
  writeFileSync(path, text);
  return textRevision(text);
}
