import { createHash } from 'node:crypto';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { load } from 'cheerio';
import TurndownService from 'turndown';
import { availablePath, entry, localExportDirectory } from '../../../modules/workspace';
import type { ShuiyuanPost } from '../contract';
import { imageExtensions } from './media';
import { shuiyuanTopicUrl, getShuiyuanTopic, loadShuiyuanPosts, SHUIYUAN_ORIGIN } from './api';
import { loadShuiyuanCredential } from './credentials';
import { noteShuiyuanResponse, waitForShuiyuanBackgroundSlot } from './budget';

async function onlineTopic(topicId: number) {
  const signal = new AbortController().signal;
  const detail = await getShuiyuanTopic(topicId, undefined, signal);
  const posts = new Map(detail.posts.map((post) => [post.id, post]));
  const missing = detail.stream.filter((id) => !posts.has(id));
  for (let i = 0; i < missing.length; i += 100) {
    for (const post of await loadShuiyuanPosts(topicId, missing.slice(i, i + 100), signal))
      posts.set(post.id, post);
  }
  if (detail.stream.some((id) => !posts.has(id))) throw new Error('有楼层未能读取，请重试导出');
  return {
    title: detail.title,
    posts: [...posts.values()].sort((a, b) => a.postNumber - b.postNumber),
  };
}

async function downloadAsset(original: URL, attachment: boolean) {
  let url = original;
  const signal = new AbortController().signal;
  for (let attempt = 0; attempt < 5; attempt++) {
    const site = url.origin === SHUIYUAN_ORIGIN;
    if (!site && url.origin !== 'https://shuiyuan.s3.jcloud.sjtu.edu.cn') return null;
    const keyed = site && !url.pathname.startsWith('/images/emoji/');
    const key = keyed ? loadShuiyuanCredential() : null;
    if (keyed && !key) throw new Error('请先绑定水源社区');
    if (keyed) await waitForShuiyuanBackgroundSlot(signal);
    const response = await fetch(url, {
      headers: key ? { 'User-Api-Key': key.key, 'User-Api-Client-Id': key.clientId } : {},
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
    });
    if (keyed) noteShuiyuanResponse(response);
    if (keyed && response.status === 429) {
      await response.body?.cancel();
      continue;
    }
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = new URL(location, url);
      continue;
    }
    const mime = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    const suffix = original.pathname.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toLowerCase();
    const ext =
      imageExtensions[mime] ??
      (attachment && mime && !['text/html', 'application/xhtml+xml'].includes(mime)
        ? mime === 'application/pdf'
          ? 'pdf'
          : (suffix ?? 'bin')
        : undefined);
    if (!response.ok || !ext) {
      await response.body?.cancel();
      return null;
    }
    return { bytes: Buffer.from(await response.arrayBuffer()), ext };
  }
  return null;
}

export async function exportShuiyuanTopic(topicId: number, parentId: string | null) {
  const parent = localExportDirectory(parentId);
  const topic = await onlineTopic(topicId);
  return writeTopicMarkdown(topicId, parentId, parent, topic, downloadAsset);
}

export async function writeTopicMarkdown(
  topicId: number,
  parentId: string | null,
  parent: string,
  topic: {
    title: string;
    posts: Pick<
      ShuiyuanPost,
      'username' | 'postNumber' | 'createdAt' | 'replyToPostNumber' | 'cooked'
    >[];
  },
  getAsset: (url: URL, attachment: boolean) => Promise<{ bytes: Buffer; ext: string } | null>,
  note?: string,
) {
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
          const asset = missing.has(address.href)
            ? null
            : await getAsset(address, tag.hasClass('attachment'));
          if (asset) {
            assets ??= await mkdtemp(join(parent, 'shuiyuan-' + topicId + '-'));
            const name =
              createHash('sha256').update(address.href).digest('hex').slice(0, 32) +
              '.' +
              asset.ext;
            await writeFile(join(assets, name), asset.bytes, { flag: 'wx' });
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
    const path = availablePath(parent, topic.title.slice(0, 150) + '.md');
    const file = await open(path, 'wx');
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
    return { ...entry(path), parentId };
  } catch (error) {
    if (assets) await rm(assets, { recursive: true, force: true });
    throw error;
  }
}
