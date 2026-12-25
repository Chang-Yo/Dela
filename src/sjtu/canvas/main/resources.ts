import { exportCanvasSourceToDirectory } from './export';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { ResourceResolver } from '../../../core/capabilities/resources';
import { canvasFileRefSchema } from '../contract';
import {
  entry,
  localExportDirectory,
  previewFileResponse,
  readDocument,
  type ResourceContent,
} from '../../../modules/workspace';
import { cachedFile, canvasFilePath, canvasPreviewPath, getSource, readCanvasPage } from './api';

// Canvas 只按 mime 认得出图片；与工作区图片同一套视觉模型可读的位图。
const canvasImageMimes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

export async function readCanvasResource(id: string): Promise<ResourceContent> {
  const source = getSource(id);
  if (source.kind !== 'file') {
    const page = await readCanvasPage(id);
    return { ...page, format: page.format === 'html' ? 'html' : 'file' };
  }
  if (!canvasImageMimes.includes(source.mime ?? '')) return { title: source.title, format: 'file' };
  const cached = await cachedFile(source);
  return {
    title: source.title,
    format: 'image',
    bytes: await readFile(cached.path),
    mime: cached.mime,
  };
}

export const canvasResourceResolver: ResourceResolver<{ type: 'canvas'; id: string }> = {
  schema: z.object({ type: z.literal('canvas'), id: z.string().min(1).max(512) }).strict(),
  fileSchema: canvasFileRefSchema,
  description: 'Course files and pages in Canvas.',
  read: async (ref, offset, limit) =>
    readDocument(ref, await readCanvasResource(ref.id), offset, limit),
  path: ({ id }) => canvasFilePath(id),
};

export async function exportCanvasSource(sourceId: string, parentId: string | null, name?: string) {
  const path = await exportCanvasSourceToDirectory(sourceId, localExportDirectory(parentId), name);
  return { ...entry(path), parentId };
}

/** dela-resource://canvas/<资料 id>：Canvas 文件的缓存副本，只放行 PDF 与可识别的 OOXML。 */
export async function handleCanvasPreviewRequest(request: Request, url: URL): Promise<Response> {
  const path = await canvasPreviewPath(decodeURIComponent(url.pathname.slice(1)));
  return previewFileResponse(path, request);
}
