import { readFile, stat } from 'node:fs/promises';
import { z } from 'zod';
import { workspaceEntryIdSchema } from '../contract';
import { resourceAddressSchema, withResourceFile } from '@dela-agent/harness/resources';
import { entry, importWorkspaceFiles, workspaceFilePath } from './api';
import { localFileFormat, textRevision } from '@dela-agent/platform/data/text';
import {
  TEXT_FILE_MAX_BYTES,
  formatByName,
  imageMimeOf,
  isTextContent,
} from '@dela-agent/platform/protocol/files';

export interface ResourceContent {
  title: string;
  format: 'file' | 'text' | 'markdown' | 'html' | 'image';
  text?: string;
  bytes?: Uint8Array;
  mime?: string;
  revision?: string;
  url?: string;
}

/** Agent 的资源读取不生成预览地址，也不枚举解析格式。 */
export async function readWorkspaceResource(id: string): Promise<ResourceContent> {
  const item = entry(id);
  if (item.kind !== 'file') throw new Error('请选择要读取的文件');
  const named = formatByName(item.path ?? item.name);
  if (named && named !== 'markdown' && named !== 'image')
    return { title: item.name, format: 'file' };
  const path = await workspaceFilePath(id);
  return readLocalResource(path, item.name);
}

export async function readLocalResource(path: string, title: string): Promise<ResourceContent> {
  const format = localFileFormat(path);
  if (format !== 'text' && format !== 'markdown' && format !== 'image')
    return { title, format: 'file' };
  const stats = await stat(path);
  if (stats.size > TEXT_FILE_MAX_BYTES) throw new Error('文件较大，请在外部应用中打开');
  const bytes = await readFile(path);
  if (format === 'image')
    return {
      title,
      format: 'image',
      bytes,
      mime: imageMimeOf(path),
      revision: `${stats.mtimeMs}-${stats.size}`,
    };
  if (!isTextContent(bytes)) return { title, format: 'file' };
  const content = bytes.toString('utf8');
  return { title, format, text: content, revision: textRevision(content) };
}

export async function copyResourceToProject(input: unknown) {
  const { source, parentId } = z
    .object({ source: resourceAddressSchema, parentId: workspaceEntryIdSchema })
    .strict()
    .parse(input);
  return withResourceFile(source, async (path) => {
    const [entry] = await importWorkspaceFiles(parentId, [path]);
    return { ref: { type: 'workspace' as const, id: entry!.id }, entry: entry! };
  });
}
