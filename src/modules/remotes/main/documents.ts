// 远端文本复用文档编辑；大文件限长只读，PDF/Office 按 Range 拉取。
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import {
  TEXT_EDIT_MAX_BYTES,
  TEXT_PREVIEW_MAX_BYTES,
  formatByName,
  imageMimeOf,
  isLargeText,
  isTextContent,
  pastedImageExtension,
} from '../../../core/protocol/files';
import { readRemoteRange, statRemoteFile } from '../../../core/remote/operations';
import { helperSession } from '../../../core/remote/helper';
import { notifyRemoteChange } from '../../../core/remote/events';
import type { RemoteTarget } from '../../../core/remote/transport';
import type { DocumentContent } from '../../../core/protocol/workbench';

const IMAGE_LIMIT = 32 * 1024 * 1024;
const EDIT_LIMIT_MB = Math.round(TEXT_EDIT_MAX_BYTES / 1024 / 1024);

function remoteDocumentTitle(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function remotePreviewUrl(projectId: string, path: string, revision: string): string {
  const query = `path=${encodeURIComponent(path)}&v=${encodeURIComponent(revision)}`;
  return `dela-resource://remote/${encodeURIComponent(projectId)}?${query}`;
}

export function remoteDocumentMime(path: string): string {
  const ext = path.slice(path.lastIndexOf('.')).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  const image = imageMimeOf(path);
  if (image) return image;
  if (formatByName(path) === 'docx')
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (formatByName(path) === 'xlsx')
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (formatByName(path) === 'pptx')
    return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  return 'application/octet-stream';
}

export async function readRemoteDocument(
  projectId: string,
  target: RemoteTarget,
  path: string,
): Promise<DocumentContent> {
  const title = remoteDocumentTitle(path);
  const entry = await statRemoteFile(target, path);
  const size = entry.size ?? 0;
  const revision = `${entry.modifiedAt ?? 0}-${size}`;
  const format = formatByName(path);
  if (format === 'pdf' || format === 'docx' || format === 'xlsx' || format === 'pptx')
    return {
      title,
      format,
      previewUrl: remotePreviewUrl(projectId, path, revision),
      mime: remoteDocumentMime(path),
      revision,
    };
  if (format === 'image') {
    if (size > IMAGE_LIMIT)
      throw new Error(
        `图片 ${Math.round(size / 1024 / 1024)} MB，超过应用内预览上限（${IMAGE_LIMIT / 1024 / 1024} MB）`,
      );
    const bytes = await readRemoteRange(target, path, 0, size);
    return {
      title,
      format,
      bytes: new Uint8Array(bytes),
      mime: remoteDocumentMime(path),
      revision,
    };
  }
  if (size > TEXT_PREVIEW_MAX_BYTES) return { title, format: 'binary', revision };
  const head = await readRemoteRange(target, path, 0, TEXT_EDIT_MAX_BYTES + 1);
  const truncated = size > TEXT_EDIT_MAX_BYTES || head.length > TEXT_EDIT_MAX_BYTES;
  const bytes = head.subarray(0, TEXT_EDIT_MAX_BYTES);
  if (!isTextContent(bytes, truncated)) return { title, format: 'binary', revision };
  return {
    title,
    format: format === 'markdown' ? 'markdown' : 'text',
    text: truncated ? bytes.toString('utf8').replace(/\uFFFD+$/, '') : bytes.toString('utf8'),
    readOnly: truncated,
    truncated: truncated || undefined,
    large: truncated || isLargeText(bytes) || undefined,
    revision: truncated ? revision : createHash('sha256').update(bytes).digest('hex'),
  };
}

export async function saveRemoteDocument(
  target: RemoteTarget,
  path: string,
  text: string,
  revision: string,
): Promise<string> {
  if (Buffer.byteLength(text, 'utf8') > TEXT_EDIT_MAX_BYTES)
    throw new Error(`文件超过 ${EDIT_LIMIT_MB} MB，无法保存`);
  const next = await helperSession(target).saveText(path, text, revision);
  notifyRemoteChange(posix.dirname(path));
  return next;
}

export async function saveRemoteImage(
  target: RemoteTarget,
  path: string,
  name: string,
  bytes: Uint8Array,
): Promise<string> {
  if (formatByName(path) !== 'markdown') throw new Error('只有 Markdown 文件可以插入图片');
  const extension = pastedImageExtension(name, bytes);
  const directory = posix.dirname(path);
  const helper = helperSession(target);
  const entries = new Set((await helper.list(directory)).map((entry) => entry.name));
  let filename = `image${extension}`;
  for (let index = 1; entries.has(filename); index += 1) filename = `image-${index}${extension}`;
  await helper.writeFile(posix.join(directory, filename), Buffer.from(bytes), true);
  notifyRemoteChange(directory);
  return filename;
}
