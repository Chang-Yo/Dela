import { hostPorts } from '@dela-agent/platform/ports';
import type { NotificationCategory, NotificationItem, NotificationTarget } from '../contract';

export interface NoticeSource {
  id: string;
  /** 当前账号键，未登录时为 null；换账号后旧账号的通知不再显示。 */
  account(): string | null;
  /** 抛出的错误记为该来源的刷新错误；成功时由来源自行调用 saveNotificationRefresh。 */
  refresh(account: string, force: boolean): Promise<void>;
  /** 来源直接提供自己的条目，避免在消息表复制数据，条目 ID 以来源名和冒号开头。 */
  local?(): { items: NotificationItem[]; lastSuccessAt: string | null; error: string | null };
  /** 解释来源自己写入的 href；返回 null 的行视为损坏，不显示。 */
  link(href: Record<string, unknown>, id: string): NoticeLink | null;
  /** 标记一条通知已读前调用，可连带标记同组的其他通知；抛出时该条保持未读并记为来源错误。 */
  markRead?(id: string, account: string): void | Promise<void>;
  /** 全部已读前调用，失败语义同 markRead。 */
  markAllRead?(account: string): Promise<void>;
}

export interface NoticeLink {
  target: NotificationTarget;
  group?: string;
}

export interface StoredNotice {
  id: string;
  source: string;
  title: string;
  href: object;
}

const noticeSources = new Map<string, NoticeSource>();
// 按来源和身份合并同一轮读取。稍后注册的应用不能被其他应用的刷新吞掉。
const activeRefresh = new WeakMap<NoticeSource, { key: string; done: Promise<void> }>();

export function registerNoticeSource(source: NoticeSource, signal?: AbortSignal): void {
  noticeSources.set(source.id, source);
  signal?.addEventListener(
    'abort',
    () => {
      if (noticeSources.get(source.id) === source) {
        noticeSources.delete(source.id);
        publishNotificationState();
      }
    },
    { once: true },
  );
}

interface NotificationRow {
  id: string;
  source: string;
  title: string;
  body: string;
  created_at: string;
  read_at: string | null;
  href: string;
  category: NotificationCategory | null;
  count: number;
}

const database = () => hostPorts().database();

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function currentAccounts(sources?: readonly string[]): Map<string, string> {
  const accounts = new Map<string, string>();
  for (const source of noticeSources.values()) {
    if (sources && !sources.includes(source.id)) continue;
    try {
      const key = source.account();
      if (key) accounts.set(source.id, key);
    } catch {
      // 损坏的凭据视同未登录，不能连带隐藏其他来源的通知。
    }
  }
  return accounts;
}

function linkOf(source: string, href: object, id: string): NoticeLink | null {
  return noticeSources.get(source)?.link(href as Record<string, unknown>, id) ?? null;
}

interface NotificationCenter {
  changed(): void;
  show(id: string, title: string, body: string, target: NotificationTarget): void;
  snoozed(): boolean;
}

let center: NotificationCenter | undefined;
let armed = false;
let arrival:
  | {
      notify: (item: StoredNotice, body: string) => void;
      sources?: () => readonly string[];
    }
  | undefined;

export function registerNotificationCenter(listener: NotificationCenter) {
  center = listener;
}

export function onNotificationArrival(
  notify: (item: StoredNotice, body: string) => void,
  sources?: () => readonly string[],
) {
  arrival = { notify, sources };
  return () => {
    arrival = undefined;
  };
}

export function publishNotificationState(): void {
  center?.changed();
}

export function systemNotifyItem(notice: StoredNotice, body = '', alertBody = body): void {
  const link = linkOf(notice.source, notice.href, notice.id);
  if (!link) return;
  arrival?.notify(notice, body);
  if (armed) center?.show(notice.id, notice.title, alertBody, link.target);
}

export function systemNotifyToast(title: string, body: string): void {
  if (!center || (armed && !center.snoozed())) hostPorts().notifier.show(title, body);
}

export function readMessages(sources?: readonly string[]) {
  const db = database();
  const accounts = currentAccounts(sources);
  const active = [...accounts].filter(([source]) => !noticeSources.get(source)?.local);
  const where = active.length
    ? active.map(() => '(source = ? AND account_key = ?)').join(' OR ')
    : '0';
  const bindings = active.flat();
  const rows = db
    .prepare(
      `SELECT id, source, title, body, created_at, read_at, href, category, count FROM notifications
       WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT 200`,
    )
    .all(...bindings) as NotificationRow[];
  const items = rows.flatMap((row): NotificationItem[] => {
    try {
      const link = linkOf(row.source, JSON.parse(row.href) as object, row.id);
      if (!link) return [];
      return [
        {
          id: row.id,
          source: row.source,
          category: row.category,
          count: row.count,
          title: row.title,
          body: row.body,
          createdAt: row.created_at,
          readAt: row.read_at,
          target: link.target,
          group: link.group ?? null,
        },
      ];
    } catch {
      // 损坏的行不能让整个通知中心不可用。
      return [];
    }
  });
  const { totalCount, unreadCount } = db
    .prepare(
      `SELECT COUNT(*) AS totalCount, COALESCE(SUM(read_at IS NULL), 0) AS unreadCount
       FROM notifications WHERE ${where}`,
    )
    .get(...bindings) as { totalCount: number; unreadCount: number };
  const refresh: Record<string, { lastSuccessAt: string | null; error: string | null }> = {};
  const local: NotificationItem[] = [];
  for (const [source, key] of accounts) {
    const direct = noticeSources.get(source)?.local?.();
    if (direct) {
      local.push(...direct.items);
      refresh[source] = { lastSuccessAt: direct.lastSuccessAt, error: direct.error };
      continue;
    }
    const row = db
      .prepare(
        'SELECT last_success_at, error FROM notification_refreshes WHERE source = ? AND account_key = ?',
      )
      .get(source, key) as { last_success_at: string | null; error: string | null } | undefined;
    refresh[source] = { lastSuccessAt: row?.last_success_at ?? null, error: row?.error ?? null };
  }
  return { items, local, totalCount, unreadCount, refresh };
}

export function saveNotificationRefresh(source: string, key: string, error: string | null): void {
  const now = new Date().toISOString();
  database()
    .prepare(
      `INSERT INTO notification_refreshes (source, account_key, last_success_at, error) VALUES (?, ?, ?, ?)
       ON CONFLICT(source, account_key) DO UPDATE SET
         last_success_at = CASE WHEN excluded.error IS NULL THEN excluded.last_success_at ELSE notification_refreshes.last_success_at END,
         error = excluded.error`,
    )
    .run(source, key, error === null ? now : null, error);
}

export function upsertNotification(
  source: string,
  accountKey: string,
  id: string,
  title: string,
  body: string,
  createdAt: string,
  href: object,
  category: NotificationCategory | null = null,
  count = 1,
  remoteReadAt: string | null = null,
): void {
  database()
    .prepare(
      `INSERT INTO notifications (id, source, account_key, title, body, created_at, read_at, source_unread, href, category, count)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, body = excluded.body, created_at = excluded.created_at,
         source_unread = 1, href = excluded.href, category = excluded.category, count = excluded.count,
         read_at = CASE
           WHEN excluded.read_at IS NOT NULL THEN COALESCE(notifications.read_at, excluded.read_at)
           WHEN excluded.count > notifications.count THEN NULL
           ELSE notifications.read_at END`,
    )
    .run(
      id,
      source,
      accountKey,
      title,
      body,
      createdAt,
      remoteReadAt,
      JSON.stringify(href),
      category,
      count,
    );
}

export function hasNotificationBaseline(source: string, key: string) {
  return !!database()
    .prepare(
      'SELECT 1 FROM notification_refreshes WHERE source = ? AND account_key = ? AND last_success_at IS NOT NULL',
    )
    .get(source, key);
}

export function existingNotifications(source: string, key: string): Map<string, number> {
  return new Map(
    (
      database()
        .prepare('SELECT id, count FROM notifications WHERE source = ? AND account_key = ?')
        .all(source, key) as { id: string; count: number }[]
    ).map((row) => [row.id, row.count]),
  );
}

/** 已存在则保持原样（不覆盖标题与已读状态）。 */
export function insertNotificationIfAbsent(
  source: string,
  accountKey: string,
  id: string,
  title: string,
  body: string,
  createdAt: string,
  href: object,
): void {
  database()
    .prepare(
      `INSERT OR IGNORE INTO notifications (id, source, account_key, title, body, created_at, read_at, source_unread, href)
       VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?)`,
    )
    .run(id, source, accountKey, title, body, createdAt, JSON.stringify(href));
}

export function storedNotice(
  source: string,
  id: string,
): { title: string; createdAt: string; href: object } | undefined {
  const row = database()
    .prepare('SELECT title, created_at, href FROM notifications WHERE id = ? AND source = ?')
    .get(id, source) as { title: string; created_at: string; href: string } | undefined;
  return row && { title: row.title, createdAt: row.created_at, href: JSON.parse(row.href) };
}

export function storedNotifications(
  source: string,
  key: string,
): { id: string; category: NotificationCategory | null; unread: boolean; href: object }[] {
  return (
    database()
      .prepare(
        'SELECT id, category, read_at, href FROM notifications WHERE source = ? AND account_key = ?',
      )
      .all(source, key) as {
      id: string;
      category: NotificationCategory | null;
      read_at: string | null;
      href: string;
    }[]
  ).map((row) => ({
    id: row.id,
    category: row.category,
    unread: row.read_at === null,
    href: JSON.parse(row.href),
  }));
}

export function deleteNotifications(ids: readonly string[]): void {
  database()
    .prepare('DELETE FROM notifications WHERE id IN (SELECT value FROM json_each(?))')
    .run(JSON.stringify(ids));
}

/** 设为已读时沿用已有已读时刻，原本没有则用通知时间占位；设为未读则清空。 */
export function setNotificationsRead(ids: readonly string[], read: boolean): void {
  database()
    .prepare(
      `UPDATE notifications SET read_at = ${read ? 'COALESCE(read_at, created_at)' : 'NULL'}
       WHERE id IN (SELECT value FROM json_each(?))`,
    )
    .run(JSON.stringify(ids));
}

export function markNotificationsRead(ids: readonly string[]): void {
  database()
    .prepare(
      `UPDATE notifications SET read_at = COALESCE(read_at, ?)
       WHERE id IN (SELECT value FROM json_each(?))`,
    )
    .run(new Date().toISOString(), JSON.stringify(ids));
}

export async function refreshMessages(force = false, sources?: readonly string[]): Promise<void> {
  const accounts = currentAccounts(sources);
  await Promise.all(
    [...noticeSources.values()].map((source) => {
      const key = accounts.get(source.id);
      if (!key || source.local) return;
      const active = activeRefresh.get(source);
      if (active?.key === key) return active.done;
      const done = Promise.resolve()
        .then(async () => {
          if (noticeSources.get(source.id) === source && source.account() === key)
            await source.refresh(key, force);
        })
        .catch((error: unknown) => {
          if (noticeSources.get(source.id) === source && source.account() === key)
            saveNotificationRefresh(source.id, key, errorText(error));
        })
        .finally(() => {
          if (activeRefresh.get(source)?.done === done) activeRefresh.delete(source);
        });
      activeRefresh.set(source, { key, done });
      return done;
    }),
  );
  armed = true;
}

export function startMessages() {
  if (!center && !arrival) return;
  async function poll() {
    if (!center && !arrival) return;
    const sources = center ? undefined : arrival?.sources?.();
    if (sources?.length === 0) return;
    await refreshMessages(false, sources);
    publishNotificationState();
  }
  function refresh() {
    void poll().catch((error: unknown) => console.error('Message refresh failed', error));
  }
  refresh();
  const timer = setInterval(refresh, 2 * 60_000);
  return () => clearInterval(timer);
}

function markNotificationRowsRead(id: string | null, accounts: Array<[string, string]>): void {
  if (accounts.length === 0) return;
  database()
    .prepare(
      `UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE (? IS NULL OR id = ?)
       AND (${accounts.map(() => '(source = ? AND account_key = ?)').join(' OR ')})`,
    )
    .run(new Date().toISOString(), id, id, ...accounts.flat());
}

export async function markMessageRead(id: string): Promise<void> {
  const local = noticeSources.get(id.split(':', 1)[0]!);
  if (local?.local) {
    const key = local.account();
    if (key) await local.markRead?.(id, key);
    return;
  }
  const row = database()
    .prepare('SELECT source, account_key FROM notifications WHERE id = ?')
    .get(id) as { source: string; account_key: string } | undefined;
  if (!row || currentAccounts([row.source]).get(row.source) !== row.account_key) return;
  try {
    await noticeSources.get(row.source)?.markRead?.(id, row.account_key);
    markNotificationRowsRead(id, [[row.source, row.account_key]]);
  } catch (error) {
    saveNotificationRefresh(row.source, row.account_key, errorText(error));
  }
}

export async function markAllMessagesRead(sources?: readonly string[]): Promise<void> {
  const accounts = [...currentAccounts(sources)];
  const marked = await Promise.all(
    accounts.map(async ([source, key]): Promise<Array<[string, string]>> => {
      try {
        const provider = noticeSources.get(source)!;
        await provider.markAllRead?.(key);
        return provider.local ? [] : [[source, key]];
      } catch (error) {
        saveNotificationRefresh(source, key, errorText(error));
        return [];
      }
    }),
  );
  markNotificationRowsRead(null, marked.flat());
}
