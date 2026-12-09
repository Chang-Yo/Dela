import { extname } from 'node:path';
import { load } from 'cheerio';
import { constants } from 'node:fs';
import { copyFile, writeFile } from 'node:fs/promises';
import TurndownService from 'turndown';
import { availablePath } from '../../../modules/workspace/runtime';
import { canvasFilePath, getSource, readCanvasPage } from './api';

export async function exportCanvasSourceToDirectory(
  sourceId: string,
  parent: string,
  name?: string,
) {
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
  return path;
}
