import { readFile } from 'node:fs/promises';
import { hostPorts } from '../../../core/ports';
import { CANVAS_SOURCE_PREFIX } from '../contract';
import { z } from 'zod';
import { extname } from 'node:path';
import { load } from 'cheerio';
import { constants } from 'node:fs';
import { copyFile, writeFile } from 'node:fs/promises';
import TurndownService from 'turndown';
import type { ResourceResolver } from '../../../core/capabilities/resources';
import {
  availablePath,
  entry,
  localExportDirectory,
  previewFileResponse,
  readDocument,
  type WorkspaceSource,
  type ResourceContent,
} from '../../../modules/workspace';
import { cachedFile, canvasFilePath, canvasPreviewPath, getSource, readCanvasPage, readCanvasSource } from './api';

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

export const canvasWorkspaceSource: WorkspaceSource = {
  prefix: CANVAS_SOURCE_PREFIX,
  validate(sourceId) {
    if (!hostPorts().database().prepare('SELECT 1 FROM canvas_sources WHERE id=?').get(sourceId))
      throw new Error('资料不存在，请先同步课程');
  },
  filePath: canvasFilePath,
  preview: readCanvasSource,
  read: readCanvasResource,
};

export const canvasResourceResolver: ResourceResolver<{ type: 'canvas'; id: string }> = {
  schema: z.object({ type: z.literal('canvas'), id: z.string().min(1).max(512) }).strict(),
  description: 'Canvas 资料库中的课程文件与页面',
  read: async (ref, offset, limit) =>
    readDocument(ref, await readCanvasResource(ref.id), offset, limit),
  path: ({ id }) => canvasFilePath(id),
};

export async function exportCanvasSource(sourceId: string, parentId: string | null, name?: string) {
  const parent = localExportDirectory(parentId);
  const source = getSource(sourceId);
  const title = name ?? source.title;
  let path: string;
  if (source.kind === 'file') {
    const cached = await canvasFilePath(sourceId);
    const extension = extname(source.title) || extname(cached);
    path = availablePath(
      parent,
      title.toLowerCase().endsWith(extension.toLowerCase()) ? title : title + extension,
    );
    await copyFile(cached, path, constants.COPYFILE_EXCL);
  } else {
    const page = await readCanvasPage(sourceId);
    if (!page.text && !page.url) throw new Error('此资料没有可导出的正文或来源链接');
    const $ = load(page.text ?? '', null, false);
    $('script,style,iframe').remove();
    for (const el of $('a[href], img[src]').toArray()) {
      const key = el.tagName === 'img' ? 'src' : 'href';
      const url = URL.parse($(el).attr(key)!, page.url || 'https://oc.sjtu.edu.cn');
      if (url && ['https:', 'http:', 'mailto:'].includes(url.protocol)) $(el).attr(key, url.href);
      else $(el).removeAttr(key);
    }
    const body = new TurndownService().turndown($.html());
    path = availablePath(parent, title + '.md');
    await writeFile(path, ['# ' + page.title, page.url, body].filter(Boolean).join('\n\n') + '\n', {
      flag: 'wx',
    });
  }
  return { ...entry(path), parentId };
}

/** dela-resource://canvas/<资料 id>：Canvas 文件的缓存副本，只放行 PDF 与可识别的 OOXML。 */
export async function handleCanvasPreviewRequest(request: Request, url: URL): Promise<Response> {
  const path = await canvasPreviewPath(decodeURIComponent(url.pathname.slice(1)));
  return previewFileResponse(path, request);
}
