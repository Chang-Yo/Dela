import { load } from 'cheerio';
import { hostPorts } from '../../../core/ports';
import {
  insertNotificationIfAbsent,
  saveNotificationRefresh,
  storedNotice,
  systemNotifyItem,
  type NoticeSource,
} from '../../../modules/notifications';
import type { ShsmuJwcNotice, ShsmuJwcSummary } from '../contract';

const origin = 'https://www.shsmu.edu.cn';
const listUrl = `${origin}/jwc/index/jwgg.htm`;
const accountKey = 'students';
const stateKey = 'sync';
const checkInterval = 30 * 60_000;

const notices = new Map<string, ShsmuJwcNotice>();
let nextCheckAt = 0;

interface ListPage {
  items: ShsmuJwcSummary[];
}

function fetchText(url: string): Promise<Response> {
  return fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
      'Accept-Language': 'zh-CN,zh;q=0.9',
    },
    signal: AbortSignal.timeout(20_000),
  });
}

export function parseShsmuJwcList(html: string, pageUrl: string): ListPage {
  const $ = load(html);
  const items: ShsmuJwcSummary[] = [];
  $('.ny-right ul > li > a').each((_index, element) => {
    const link = $(element);
    const href = link.attr('href');
    if (!href) return;
    const url = new URL(href, pageUrl);
    const id = url.pathname.match(/\/info\/\d+\/(\d+)\.htm$/)?.[1];
    const meta = link.find('div').first();
    const info = link.children('div').eq(1);
    const title = info.find('h3').text().trim();
    const monthDay = meta.find('p').text().trim();
    const year = meta.find('span').text().trim();
    const summary = info.find('p.l2').text().trim();
    const date = /^(\d{1,2})\/(\d{1,2})$/.exec(monthDay);
    if (url.origin !== origin || !id || !title || !year || !date || !/^\d{4}$/.test(year))
      throw new Error('交医教务处通知列表内容不完整');
    items.push({
      id: `shsmu-jwc:${id}`,
      title,
      summary,
      publishedAt: new Date(
        `${year}-${date[1]!.padStart(2, '0')}-${date[2]!.padStart(2, '0')}T00:00:00+08:00`,
      ).toISOString(),
      url: url.href,
    });
  });
  if (items.length === 0) throw new Error('未能读取交医教务处通知列表');
  return { items };
}

export async function listShsmuJwcNotices(): Promise<ShsmuJwcSummary[]> {
  const response = await fetchText(listUrl);
  if (!response.ok) throw new Error(`交医教务处请求失败（${response.status}）`);
  return parseShsmuJwcList(await response.text(), listUrl).items;
}

interface SyncState {
  seen: string[];
  checkedAt: number;
}

function loadState(): SyncState | null {
  const row = hostPorts()
    .database()
    .prepare('SELECT value FROM shsmu_jwc_state WHERE key = ?')
    .get(stateKey) as { value: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value) as SyncState;
  } catch {
    return null;
  }
}

export async function refreshShsmuJwc(force = false): Promise<void> {
  const previous = loadState();
  if (previous && !force && Date.now() < Math.max(nextCheckAt, previous.checkedAt + checkInterval))
    return;
  nextCheckAt = Date.now() + checkInterval;
  try {
    const items = await listShsmuJwcNotices();
    const seen = new Set(previous?.seen ?? []);
    const added = items.filter((item) => !seen.has(item.id));
    for (const item of items) seen.add(item.id);
    const database = hostPorts().database();
    database.transaction(() => {
      for (const item of added)
        insertNotificationIfAbsent(
          'shsmu-jwc',
          accountKey,
          item.id,
          item.title,
          item.summary,
          item.publishedAt,
          { kind: 'shsmu-jwc', url: item.url },
        );
      database
        .prepare(
          `INSERT INTO shsmu_jwc_state (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        )
        .run(stateKey, JSON.stringify({ seen: [...seen], checkedAt: Date.now() }));
      saveNotificationRefresh('shsmu-jwc', accountKey, null);
    })();
    if (previous) {
      for (const item of added)
        systemNotifyItem({
          id: item.id,
          source: 'shsmu-jwc',
          title: item.title,
          href: { kind: 'shsmu-jwc', url: item.url },
        });
    }
  } catch (error) {
    saveNotificationRefresh(
      'shsmu-jwc',
      accountKey,
      error instanceof Error ? error.message : String(error),
    );
  }
}

export async function getShsmuJwcNotice(url: string): Promise<ShsmuJwcNotice> {
  const target = new URL(url);
  if (target.origin !== origin || !/^\/jwc\/info\/\d+\/\d+\.htm$/.test(target.pathname))
    throw new Error('此通知不在交医教务处网站内');
  const articleId = target.pathname.match(/(\d+)\.htm$/)?.[1];
  if (!articleId) throw new Error('通知地址无效');
  const cached = notices.get(target.href);
  if (cached) return cached;
  const row = storedNotice('shsmu-jwc', `shsmu-jwc:${articleId}`);
  const response = await fetchText(target.href);
  if (!response.ok) throw new Error(`交医教务处正文请求失败（${response.status}）`);
  const $ = load(await response.text());
  const title = $('.art-tit h3').first().text().trim() || row?.title || '';
  const published = /时间：(\d{4}-\d{2}-\d{2})/.exec($('.art-tit').text())?.[1];
  if (!title) throw new Error('未能读取通知标题');
  $('script, style').remove();
  const content = $('#vsb_content .v_news_content').first();
  const html = (content.length ? content : $('.v_news_content').first()).html();
  if (!html) throw new Error('未能读取通知正文，请查看原文');
  const notice: ShsmuJwcNotice = {
    id: `shsmu-jwc:${articleId}`,
    title,
    publishedAt: published
      ? new Date(`${published}T00:00:00+08:00`).toISOString()
      : (row?.createdAt ?? new Date().toISOString()),
    url: target.href,
    html,
  };
  notices.set(target.href, notice);
  return notice;
}

export const shsmuJwcNoticeSource: NoticeSource = {
  id: 'shsmu-jwc',
  account: () => accountKey,
  refresh: (_account, force) => refreshShsmuJwc(force),
  link: ({ url }) => {
    if (typeof url !== 'string') return null;
    try {
      return new URL(url).origin === origin ? { target: { page: 'shsmu-jwc', url } } : null;
    } catch {
      return null;
    }
  },
};
