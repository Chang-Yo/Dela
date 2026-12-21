import { createHash } from 'node:crypto';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { load } from 'cheerio';
import TurndownService from 'turndown';
import type { readTopic } from './snapshot-files';

const SHUIYUAN_ORIGIN = 'https://shuiyuan.sjtu.edu.cn';
const shuiyuanTopicUrl = (id: number) => SHUIYUAN_ORIGIN + '/t/topic/' + id;

export async function writeTopicMarkdown(
  topicId: number,
  parent: string,
  fileName: string,
  topic: Awaited<ReturnType<typeof readTopic>>,
) {
  const { note, getAsset } = topic;
  if (!topic.posts.length) throw new Error('没有可导出的楼层');
  const url = shuiyuanTopicUrl(topicId);
  const markdown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
  const sections = ['# ' + topic.title, '[水源原帖](' + url + ')'];
  if (note) sections.push(note);
  const floors = new Set(topic.posts.map((post) => post.postNumber));
  const files = new Map<string, string>();
  const missing = new Set<string>();
  let assets: string | undefined;
  try {
    for (const post of topic.posts) {
      const $ = load(post.cooked, null, false);
      $('script, style, iframe, svg, img.avatar, .lightbox .meta, .quote-controls').remove();
      for (const el of $('a.lightbox').toArray()) {
        const a = $(el),
          img = a.find('img').first();
        if (!img.length) continue;
        if (a.attr('href')) img.attr('src', a.attr('href')!);
        a.replaceWith(img);
      }
      for (const el of $('img[src], a.attachment[href], a.lightbox[href]').toArray()) {
        const tag = $(el);
        const attr = el.tagName === 'img' ? 'src' : 'href';
        const raw = tag.attr(attr)!;
        const address = URL.parse(raw, SHUIYUAN_ORIGIN);
        if (!address) {
          tag.removeAttr(attr);
          continue;
        }
        let path = files.get(address.href);
        if (!path) {
          const asset = missing.has(address.href) ? null : await getAsset(address);
          if (asset) {
            assets ??= await mkdtemp(join(parent, 'shuiyuan-' + topicId + '-'));
            const name =
              createHash('sha256').update(address.href).digest('hex').slice(0, 32) +
              '.' +
              asset.ext;
            await writeFile(join(assets, name), asset.bytes, { flag: 'wx', mode: 0o600 });
            path = basename(assets) + '/' + name;
            files.set(address.href, path);
          }
        }
        if (path) tag.attr(attr, path);
        else if (['https:', 'http:'].includes(address.protocol)) {
          missing.add(address.href);
          tag.attr(attr, address.href);
          if (attr === 'src')
            tag.replaceWith(
              $('<a>')
                .attr('href', address.href)
                .text(tag.attr('alt') || '在线图片'),
            );
        } else throw new Error('无法读取帖子中的本地资源');
      }
      for (const el of $('a[href]').toArray()) {
        const a = $(el),
          href = a.attr('href')!;
        if (assets && href.startsWith(basename(assets) + '/')) continue;
        const dest = URL.parse(href, SHUIYUAN_ORIGIN);
        if (dest && ['https:', 'http:', 'mailto:'].includes(dest.protocol))
          a.attr('href', dest.href);
        else a.removeAttr('href');
      }
      for (const el of $('aside.quote').toArray()) {
        const q = $(el),
          f = Number(q.attr('data-post')),
          t = Number(q.attr('data-topic'));
        if (f > 0 && t > 0)
          q.find('.title')
            .first()
            .replaceWith(
              $('<p>').append(
                $('<a>')
                  .attr(
                    'href',
                    t === topicId && floors.has(f)
                      ? '#第-' + f + '-楼'
                      : shuiyuanTopicUrl(t) + '/' + f,
                  )
                  .text(
                    '引用 ' +
                      (q.attr('data-display-name') || q.find('.title').text().trim()) +
                      ' · 第 ' +
                      f +
                      ' 楼',
                  ),
              ),
            );
      }
      const n = post.postNumber;
      const reply = post.replyToPostNumber;
      sections.push(
        '## 第 ' + n + ' 楼',
        [
          post.username,
          post.createdAt,
          reply
            ? '[回复第 ' +
              reply +
              ' 楼](' +
              (floors.has(reply) ? '#第-' + reply + '-楼' : url + '/' + reply) +
              ')'
            : '',
          '[原楼](' + url + '/' + n + ')',
        ]
          .filter(Boolean)
          .join(' · '),
        markdown.turndown($.html()),
      );
    }
    if (missing.size) sections.splice(2, 0, '有 ' + missing.size + ' 个资源仅保留在线链接。');
    const path = join(parent, fileName);
    const file = await open(path, 'wx', 0o600);
    try {
      try {
        await file.writeFile(sections.join('\n\n') + '\n');
      } finally {
        await file.close();
      }
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    }
    return path;
  } catch (error) {
    if (assets) await rm(assets, { recursive: true, force: true });
    throw error;
  }
}
