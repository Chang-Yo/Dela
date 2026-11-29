// 院系通知订阅来源：把用户提供的通知公告列表页登记为一个通用通知来源，
// 通过 parse.ts 的启发式解析抓取各部处新公告，点开在浏览器查看原文。
import { hostPorts } from '../../../core/ports';
import {
  deleteNotifications,
  insertNotificationIfAbsent,
  saveNotificationRefresh,
  storedNotifications,
  systemNotifyItem,
  type NoticeSource,
} from '../../../modules/notifications';
import type { NoticeFeed } from '../contract';
import { pageTitle, parseNoticeList, type NoticeListItem } from './parse';

const SOURCE = 'notice';
const ACCOUNT = 'feeds';
const CHECK_INTERVAL = 20 * 60_000;
const IMPORT_WINDOW = 60 * 24 * 60 * 60_000;

interface FeedRow {
  id: number;
  url: string;
  title: string;
  etag: string | null;
  modified: string | null;
  seen: string;
  checked_at: number;
  synced_at: string | null;
}

const db = () => hostPorts().database();

function feedRows(): FeedRow[] {
  return db().prepare('SELECT * FROM notice_feeds ORDER BY id').all() as FeedRow[];
}

function listFeeds(): NoticeFeed[] {
  return feedRows().map(({ id, url, title }) => ({ id, url, title }));
}

function notificationId(feedId: number, key: string): string {
  return `notice:${feedId}:${key}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeUrl(input: string): string {
  const url = new URL(input.trim());
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('只支持 http 或 https 链接');
  url.hash = '';
  return url.href;
}

async function addFeed(input: string): Promise<NoticeFeed[]> {
  const url = normalizeUrl(input);
  if (db().prepare('SELECT 1 FROM notice_feeds WHERE url = ?').get(url))
    throw new Error('该通知来源已订阅');
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`无法访问该页面（${response.status}）`);
  const html = await response.text();
  const items = parseNoticeList(html, url);
  const info = db()
    .prepare(
      'INSERT INTO notice_feeds (url, title, etag, modified, checked_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(
      url,
      pageTitle(html) || new URL(url).hostname,
      response.headers.get('etag'),
      response.headers.get('last-modified'),
      Date.now(),
    ) as { lastInsertRowid: number | bigint };
  importBaseline(Number(info.lastInsertRowid), items);
  saveNotificationRefresh(SOURCE, ACCOUNT, null);
  return listFeeds();
}

function importBaseline(feedId: number, items: NoticeListItem[]): void {
  const cutoff = Date.now() - IMPORT_WINDOW;
  db().transaction(() => {
    for (const item of items)
      if (Date.parse(item.createdAt) >= cutoff)
        insertNotificationIfAbsent(
          SOURCE,
          ACCOUNT,
          notificationId(feedId, item.key),
          item.title,
          '',
          item.createdAt,
          { feedId, url: item.url },
        );
    db()
      .prepare('UPDATE notice_feeds SET seen = ?, synced_at = ? WHERE id = ?')
      .run(JSON.stringify(items.map((item) => item.key)), new Date().toISOString(), feedId);
  })();
}

function removeFeed(id: number): NoticeFeed[] {
  const ids = storedNotifications(SOURCE, ACCOUNT)
    .filter((notice) => (notice.href as { feedId?: number }).feedId === id)
    .map((notice) => notice.id);
  db().transaction(() => {
    deleteNotifications(ids);
    db().prepare('DELETE FROM notice_feeds WHERE id = ?').run(id);
  })();
  return listFeeds();
}

async function refreshFeed(feed: FeedRow, force: boolean): Promise<string | null> {
  if (!force && feed.synced_at && Date.now() < feed.checked_at + CHECK_INTERVAL) return null;
  const headers: Record<string, string> = {};
  if (feed.etag) headers['If-None-Match'] = feed.etag;
  if (feed.modified) headers['If-Modified-Since'] = feed.modified;
  let response: Response;
  try {
    response = await fetch(feed.url, { headers, signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    return errorText(error);
  }
  if (response.status === 304) {
    db().prepare('UPDATE notice_feeds SET checked_at = ? WHERE id = ?').run(Date.now(), feed.id);
    return null;
  }
  if (!response.ok) return `请求失败（${response.status}）`;
  let items: NoticeListItem[];
  try {
    items = parseNoticeList(await response.text(), feed.url);
  } catch (error) {
    return errorText(error);
  }
  const seen = new Set(JSON.parse(feed.seen) as string[]);
  const added = items.filter((item) => !seen.has(item.key));
  db().transaction(() => {
    for (const item of added)
      insertNotificationIfAbsent(
        SOURCE,
        ACCOUNT,
        notificationId(feed.id, item.key),
        item.title,
        '',
        item.createdAt,
        { feedId: feed.id, url: item.url },
      );
    for (const item of items) seen.add(item.key);
    db()
      .prepare(
        'UPDATE notice_feeds SET seen = ?, etag = ?, modified = ?, checked_at = ? WHERE id = ?',
      )
      .run(
        JSON.stringify([...seen]),
        response.headers.get('etag'),
        response.headers.get('last-modified'),
        Date.now(),
        feed.id,
      );
  })();
  for (const item of added)
    systemNotifyItem({
      id: notificationId(feed.id, item.key),
      source: SOURCE,
      title: item.title,
      href: { feedId: feed.id, url: item.url },
    });
  return null;
}

async function refreshNotices(force: boolean): Promise<void> {
  const errors: string[] = [];
  for (const feed of feedRows()) {
    const error = await refreshFeed(feed, force);
    if (error) errors.push(`${feed.title}：${error}`);
  }
  saveNotificationRefresh(SOURCE, ACCOUNT, errors.length ? errors.join('\n') : null);
}

export const noticeSource: NoticeSource = {
  id: SOURCE,
  account: () => (db().prepare('SELECT 1 FROM notice_feeds LIMIT 1').get() ? ACCOUNT : null),
  refresh: (_account, force) => refreshNotices(force),
  link: (href) => (typeof href.url === 'string' ? { target: { url: href.url } } : null),
};

export { addFeed, listFeeds, refreshNotices, removeFeed };
