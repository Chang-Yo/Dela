import { dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { load } from 'cheerio';
import { parseMedicalList, medicalOrigin } from './medical';
import { readSetting, writeSetting } from '../../../modules/settings';
import { hostPorts } from '../../../core/ports';
import {
  notificationSourceEnabled,
  insertNotificationIfAbsent,
  saveNotificationRefresh,
  storedNotice,
  systemNotifyItem,
  type NoticeSource,
} from '../../../modules/notifications';
import type { JwcNotice } from '../contract';

const origin = 'https://jwc.sjtu.edu.cn';
const accountKey = 'students';
const nextCheckAt = { jwc: 0, 'shsmu-jwc': 0 };
const notices = new Map<string, JwcNotice>();
let challenge: { token: string; url: string; name: string; cookie: string } | null = null;

export interface JwcListItem {
  id: string;
  source: 'jwc' | 'shsmu-jwc';
  title: string;
  body: string;
  createdAt: string;
  href: { kind: 'jwc' | 'shsmu-jwc'; url: string };
}

interface JwcSync {
  seen: string[];
  etag: string | null;
  modified: string | null;
  checkedAt: number;
}

export function parseJwcList(html: string, pageUrl: string) {
  const $ = load(html);
  const articleIds = [...html.matchAll(/['"]dynclicks_u\d+_(\d+)['"]/g)].map((match) => match[1]);
  const items: JwcListItem[] = [];
  $('.ny_right_con .Newslist > ul > li').each((index, element) => {
    const row = $(element);
    const link = row.find('.wz a');
    const url = new URL(link.attr('href')!, pageUrl);
    const articleId =
      articleIds[index] ??
      url.searchParams.get('wbnewsid') ??
      url.pathname.match(/\/(\d+)\.htm$/)?.[1];
    const title = link.find('h2').text().trim();
    const date = `${row.find('.sj p').text().trim().replace('.', '-')}-${row.find('.sj h2').text().trim().padStart(2, '0')}`;
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      !articleId ||
      !title ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)
    )
      throw new Error('教务处通知列表内容不完整');
    items.push({
      id: `jwc:${articleId}`,
      source: 'jwc',
      title,
      body: row.find('.wz p').text().trim(),
      createdAt: new Date(`${date}T00:00:00+08:00`).toISOString(),
      href: { kind: 'jwc', url: url.href },
    });
  });
  if (!items.length) throw new Error('未能读取教务处通知列表');
  const next = $('.p_next a').attr('href');
  return { items, next: next ? new URL(next, pageUrl).href : null };
}

export async function refreshJwc(
  force = false,
  source: JwcListItem['source'] = 'jwc',
): Promise<void> {
  const medical = source === 'shsmu-jwc';
  if (!notificationSourceEnabled(source)) return;
  const site = medical ? medicalOrigin : origin;
  const listUrl = site + (medical ? '/jwc/index/jwgg.htm' : '/index/mxxsdtz.htm');
  const parse = medical ? parseMedicalList : parseJwcList;
  const syncKey = source + '-sync';
  const db = hostPorts().database();
  const saved = readSetting(syncKey);
  const previous: JwcSync | null = saved ? JSON.parse(saved) : null;
  const initialSync = !previous;
  if (
    !force &&
    !initialSync &&
    Date.now() < Math.max(nextCheckAt[source], (previous?.checkedAt ?? 0) + 20 * 60_000)
  )
    return;
  nextCheckAt[source] = Date.now() + 20 * 60_000;
  try {
    const headers: Record<string, string> = {};
    if (previous?.etag) headers['If-None-Match'] = previous.etag;
    if (previous?.modified) headers['If-Modified-Since'] = previous.modified;
    const response = await fetch(listUrl, { headers, signal: AbortSignal.timeout(20_000) });
    const sync: JwcSync = previous ?? {
      seen: [],
      etag: null,
      modified: null,
      checkedAt: 0,
    };
    const added: JwcListItem[] = [];
    if (response.status !== 304) {
      if (!response.ok) throw new Error(`教务处请求失败（${response.status}）`);
      let page = parse(await response.text(), listUrl);
      const candidates = [...page.items];
      let cutoff: Date | null = null;
      if (initialSync) {
        const shanghaiOffset = 8 * 60 * 60_000;
        cutoff = new Date(Date.now() + shanghaiOffset);
        cutoff.setUTCMonth(cutoff.getUTCMonth() - 2);
        cutoff.setUTCHours(0, 0, 0, 0);
        cutoff.setTime(cutoff.getTime() - shanghaiOffset);
        while (
          page.next &&
          page.items.every((item) => Date.parse(item.createdAt) >= cutoff!.getTime())
        ) {
          if (!notificationSourceEnabled(source)) return;
          const pageUrl = page.next;
          if (new URL(pageUrl).origin !== site) throw new Error('教务处分页地址无效');
          const older = await fetch(pageUrl, { signal: AbortSignal.timeout(20_000) });
          if (!older.ok) throw new Error(`教务处历史通知请求失败（${older.status}）`);
          page = parse(await older.text(), pageUrl);
          candidates.push(...page.items);
        }
      }
      const seen = new Set(sync.seen);
      for (const item of candidates) {
        if (!seen.has(item.id) && (!cutoff || Date.parse(item.createdAt) >= cutoff.getTime()))
          added.push(item);
        seen.add(item.id);
      }
      sync.seen = [...seen];
      sync.etag = response.headers.get('etag');
      sync.modified = response.headers.get('last-modified');
    }
    if (!notificationSourceEnabled(source)) return;
    sync.checkedAt = Date.now();
    db.transaction(() => {
      for (const item of added)
        insertNotificationIfAbsent(
          source,
          accountKey,
          item.id,
          item.title,
          item.body,
          item.createdAt,
          item.href,
        );
      writeSetting(syncKey, JSON.stringify(sync));
      saveNotificationRefresh(source, accountKey, null);
    })();
    if (!initialSync) for (const item of added) systemNotifyItem(item);
  } catch (error) {
    saveNotificationRefresh(
      source,
      accountKey,
      error instanceof Error ? error.message : String(error),
    );
  }
}

export async function getJwcNotice(id: string): Promise<JwcNotice> {
  const cached = notices.get(id);
  if (cached) return cached;
  const medical = id.startsWith('shsmu-jwc:');
  const site = medical ? medicalOrigin : origin;
  const row = storedNotice(medical ? 'shsmu-jwc' : 'jwc', id);
  if (!row) throw new Error('通知不存在');
  const { url } = row.href as { url: string };
  if (new URL(url).origin !== site) throw new Error('此通知发布在外部网站，请查看原文');
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`教务处正文请求失败（${response.status}）`);
  const $ = load(await response.text());
  const content = $('.v_news_content');
  if (!content.length) throw new Error('未能读取通知正文，请查看原文');
  const attachments: JwcNotice['attachments'] = [];
  const attachmentLinks = medical
    ? '.art-body a[href]'
    : '.Newslist2 a[href], .v_news_content a[href]';
  $(attachmentLinks).each((_, element) => {
    const link = $(element);
    const target = new URL(link.attr('href')!, url);
    const fileId = target.searchParams.get('wbfileid');
    if (target.origin !== site || target.pathname !== '/system/_content/download.jsp' || !fileId)
      return;
    if (attachments.some((attachment) => attachment.id === fileId)) return;
    attachments.push({ id: fileId, name: link.text().trim() || '附件', url: target.href });
  });
  const notice = {
    id,
    title: row.title,
    publishedAt: row.createdAt,
    url,
    html: content.html()!,
    attachments,
  };
  notices.set(id, notice);
  return notice;
}

export async function getJwcCaptcha(id: string, attachmentId: string) {
  const notice = await getJwcNotice(id);
  const attachment = notice.attachments.find((item) => item.id === attachmentId);
  if (!attachment) throw new Error('附件不存在');
  const response = await fetch(attachment.url, {
    headers: { Referer: notice.url },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error('无法打开附件下载页');
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  await response.body?.cancel();
  const image = await fetch(
    `${new URL(attachment.url).origin}/system/resource/js/filedownload/createimage.jsp?randnum=${Date.now()}`,
    {
      headers: { Cookie: cookie, Referer: attachment.url },
      signal: AbortSignal.timeout(20_000),
    },
  );
  if (!image.ok || !image.headers.get('content-type')?.startsWith('image/'))
    throw new Error('验证码加载失败，请重试');
  const imageCookie = image.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  const token = randomUUID();
  const bytes = Buffer.from(await image.arrayBuffer());
  challenge = { token, url: attachment.url, name: attachment.name, cookie: imageCookie || cookie };
  return { token, image: `data:image/jpeg;base64,${bytes.toString('base64')}` };
}

export async function downloadJwcAttachment(
  token: string,
  code: string,
): Promise<{ status: 'saved' | 'canceled' | 'invalid-code' }> {
  const current = challenge;
  if (!current || current.token !== token) throw new Error('验证码已过期，请换一张');
  const url = new URL(current.url);
  url.searchParams.set('codeValue', code);
  const response = await fetch(url, {
    headers: { Cookie: current.cookie, Referer: current.url },
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`附件下载失败（${response.status}）`);
  if (response.headers.get('content-type')?.includes('text/html')) {
    await response.body?.cancel();
    return { status: 'invalid-code' };
  }
  if (!response.headers.get('content-disposition')?.includes('attachment'))
    throw new Error('服务器没有返回附件文件');
  const bytes = Buffer.from(await response.arrayBuffer());
  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: current.name.replace(/[<>:"/\\|?*]/g, '_'),
  });
  if (canceled || !filePath) return { status: 'canceled' };
  await writeFile(filePath, bytes);
  if (challenge?.token === token) challenge = null;
  return { status: 'saved' };
}

export const jwcNoticeSource: NoticeSource = {
  id: 'jwc',
  account: () => accountKey,
  refresh: (_account, force) => refreshJwc(force),
  // 教务处官网的通知在应用内阅读，转载到外部网站的交给浏览器。
  link: ({ url }, id) =>
    typeof url === 'string'
      ? { target: new URL(url).origin === origin ? { page: 'jwc', noticeId: id } : { url } }
      : null,
};

export const medicalNoticeSource: NoticeSource = {
  id: 'shsmu-jwc',
  defaultEnabled: false,
  account: () => accountKey,
  refresh: (_account, force) => refreshJwc(force, 'shsmu-jwc'),
  link: (_href, id) => ({ target: { page: 'jwc', noticeId: id } }),
};
