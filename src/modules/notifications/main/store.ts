import { emit, hostPorts } from '../../../core/ports';
import {
  getTodoState,
  markTodoRead,
  todoNotifications,
  todoSyncedAt,
  todoSyncError,
  type TaskNotice,
} from '../../todo';
import {
  notificationsContract,
  type NotificationCategory,
  type NotificationItem,
  type NotificationState,
  type NotificationTarget,
} from '../contract';
import { armSystemNotifications, NOTIFICATIONS_SNOOZE_KEY, showMessageNotice } from './system';

/** 通知来源（邮件及各模块登记的服务）。待办内置；未注册的来源不刷新，其旧通知也不显示。 */
export interface NoticeSource {
  id: string;
  defaultEnabled?: boolean;
  /** 当前账号键，未登录时为 null；换账号后旧账号的通知不再显示。 */
  account(): string | null;
  /** 抛出的错误记为该来源的刷新错误；成功时由来源自行调用 saveNotificationRefresh。 */
  refresh(account: string, force: boolean): Promise<void>;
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
let activeRefresh: Promise<NotificationState> | null = null;
/** 重开来源后的首次同步只进列表；该来源首次刷新成功后解除（进程内存，重启即清空）。 */
const silentSources = new Set<string>();
/** 按来源的刷新单飞锁：开关触发的补刷与后台轮询对同一来源并发时只跑先开始的那次。 */
const activeSourceRefreshes = new Map<string, Promise<void>>();

export function registerNoticeSource(source: NoticeSource): void {
  noticeSources.set(source.id, source);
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

export function notificationSourceEnabled(id: string): boolean {
  const row = database()
    .prepare('SELECT value FROM workspace_settings WHERE key = ?')
    .get(id + '-enabled') as { value: string } | undefined;
  return row ? row.value === '1' : (noticeSources.get(id)?.defaultEnabled ?? true);
}

export function setNotificationSourceEnabled({
  source,
  enabled,
}: {
  source: string;
  enabled: boolean;
}): NotificationState {
  if (source !== 'todo' && !noticeSources.has(source)) throw new Error('通知来源不存在');
  const wasEnabled = notificationSourceEnabled(source);
  database()
    .prepare('INSERT OR REPLACE INTO workspace_settings (key, value) VALUES (?, ?)')
    .run(source + '-enabled', enabled ? '1' : '0');
  // 从关到开时后台补一次该来源的强制刷新，列表立刻有内容。开关本身不等网络：网络型来源
  // 刷完后由 finally 再推一次状态；mail 的同步是纯本地 SQLite，在这次调用里同步完成，
  // 返回的快照已经是修正后的，连一帧旧数据都不闪。
  if (enabled && !wasEnabled) {
    const definition = noticeSources.get(source);
    if (definition) {
      silentSources.add(source);
      try {
        const key = definition.account();
        if (key)
          void refreshSource(definition, key, true)
            .catch((cause) => console.error('开启通知来源后刷新失败', cause))
            .finally(() => publishNotificationState());
      } catch {
        // 凭据暂时读不出来：保持静默，等下次轮询成功后再恢复提醒。
      }
    }
  }
  return publishNotificationState();
}

function sourcePreferences(): Record<string, boolean> {
  return Object.fromEntries(
    ['todo', ...noticeSources.keys()].map((id) => [id, notificationSourceEnabled(id)]),
  );
}

function currentAccounts(preferences = sourcePreferences()): Map<string, string> {
  const accounts = new Map<string, string>();
  for (const source of noticeSources.values()) {
    if (!preferences[source.id]) continue;
    try {
      const key = source.account();
      if (key) accounts.set(source.id, key);
    } catch {
      // 损坏的凭据视同未登录，不能连带隐藏其他来源的通知。
    }
  }
  return accounts;
}

export function todoItem(notice: TaskNotice): NotificationItem {
  return {
    id: `todo:${notice.todoId}`,
    source: 'todo',
    category: null,
    count: 1,
    title: notice.title,
    body: notice.body,
    createdAt: notice.createdAt,
    readAt: notice.readAt,
    target: { page: 'todo', todoId: notice.todoId },
    group: null,
  };
}

function linkOf(source: string, href: object, id: string): NoticeLink | null {
  return noticeSources.get(source)?.link(href as Record<string, unknown>, id) ?? null;
}

let arrivalListener: ((item: StoredNotice, body: string) => void) | undefined;
export function onNotificationArrival(listener: (item: StoredNotice, body: string) => void) {
  arrivalListener = listener;
  return () => {
    arrivalListener = undefined;
  };
}

export function deliverNotification(
  notice: StoredNotice,
  target: NotificationTarget,
  body: string,
  desktopBody = body,
): void {
  if (!notificationSourceEnabled(notice.source)) return;
  // 重开来源后的首批同步只进列表：静默到首次刷新成功为止，避免积压消息批量补弹，
  // 也不会触发「新通知」自动化。失败不解除静默，防止断网时开启、几分钟后联网又补弹。
  if (silentSources.has(notice.source)) return;
  arrivalListener?.(notice, body);
  showMessageNotice(notice.id, notice.title, desktopBody, target);
}

export function systemNotifyItem(notice: StoredNotice, body = ''): void {
  const link = linkOf(notice.source, notice.href, notice.id);
  if (link) deliverNotification(notice, link.target, body);
}

export function notificationState(sources?: readonly string[]): NotificationState {
  const db = database();
  const sourceEnabled = sourcePreferences();
  const accounts = currentAccounts(sourceEnabled);
  const active = [...accounts].filter(([source]) => !sources || sources.includes(source));
  const where = active.length
    ? active.map(() => '(source = ? AND account_key = ?)').join(' OR ')
    : '0';
  const bindings = active.flat();
  const rows = db
    .prepare(
      `SELECT id, source, title, body, created_at, read_at, href, category, count FROM notifications
       WHERE ${where} ORDER BY created_at DESC, id DESC`,
    )
    .all(...bindings) as NotificationRow[];
  // 跳转目标解析不出来的行不显示（如会话删除后级联清掉对应自动化运行，通知却留在表里）；
  // 计数也只数能显示的行，否则列表、未读角标和「共 N 条」会提到打不开的通知。
  const displayable = rows.flatMap((row): NotificationItem[] => {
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
  const snooze = (
    db
      .prepare('SELECT value FROM workspace_settings WHERE key = ?')
      .get(NOTIFICATIONS_SNOOZE_KEY) as { value: string } | undefined
  )?.value;
  const refresh: NotificationState['refresh'] = {};
  for (const [source, key] of active) {
    const row = db
      .prepare(
        'SELECT last_success_at, error FROM notification_refreshes WHERE source = ? AND account_key = ?',
      )
      .get(source, key) as { last_success_at: string | null; error: string | null } | undefined;
    refresh[source] = { lastSuccessAt: row?.last_success_at ?? null, error: row?.error ?? null };
  }
  const showTodo = sourceEnabled.todo && (!sources || sources.includes('todo'));
  const todos = showTodo ? todoNotifications().map(todoItem) : [];
  if (showTodo) {
    const todoState = getTodoState();
    refresh.todo = { lastSuccessAt: todoSyncedAt(todoState), error: todoSyncError(todoState) };
  }
  return {
    sourceEnabled,
    items: [...displayable, ...todos]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 200),
    totalCount: displayable.length + todos.length,
    unreadCount:
      displayable.filter((item) => !item.readAt).length +
      todos.filter((item) => !item.readAt).length,
    snoozedUntil: snooze && Date.parse(snooze) > Date.now() ? snooze : null,
    refresh,
  };
}

export function publishNotificationState(): NotificationState {
  const state = notificationState();
  emit(notificationsContract, 'state', state);
  return state;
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

/** 单来源刷新：解析账号键并记录刷新结果；成功即解除该来源的静默。 */
function refreshSource(source: NoticeSource, key: string, force: boolean): Promise<void> {
  const running = activeSourceRefreshes.get(source.id);
  if (running) return running;
  const run = (async () => {
    try {
      await source.refresh(key, force);
      silentSources.delete(source.id);
    } catch (error) {
      saveNotificationRefresh(source.id, key, errorText(error));
    }
  })();
  activeSourceRefreshes.set(source.id, run);
  void run
    .catch(() => {})
    .finally(() => {
      activeSourceRefreshes.delete(source.id);
    });
  return run;
}

export function refreshNotifications(force = false): Promise<NotificationState> {
  if (activeRefresh) return activeRefresh;
  activeRefresh = (async () => {
    const accounts = currentAccounts();
    await Promise.all(
      [...noticeSources.values()].map(async (source) => {
        const key = accounts.get(source.id);
        if (!key) return;
        await refreshSource(source, key, force);
      }),
    );
    // 首轮刷新构成启动基线；此后新增的通知才弹系统桌面通知。
    armSystemNotifications();
    return publishNotificationState();
  })().finally(() => {
    activeRefresh = null;
  });
  return activeRefresh;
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

export async function markNotificationRead(id: string): Promise<NotificationState> {
  if (id.startsWith('todo:')) {
    if (notificationSourceEnabled('todo')) markTodoRead(id.slice(5));
    return publishNotificationState();
  }
  const row = database()
    .prepare('SELECT source, account_key FROM notifications WHERE id = ?')
    .get(id) as { source: string; account_key: string } | undefined;
  if (!row || currentAccounts().get(row.source) !== row.account_key)
    return publishNotificationState();
  try {
    await noticeSources.get(row.source)?.markRead?.(id, row.account_key);
    markNotificationRowsRead(id, [[row.source, row.account_key]]);
  } catch (error) {
    saveNotificationRefresh(row.source, row.account_key, errorText(error));
  }
  return publishNotificationState();
}

export async function markAllNotificationsRead(
  sources?: readonly string[],
): Promise<NotificationState> {
  if ((!sources || sources.includes('todo')) && notificationSourceEnabled('todo'))
    markTodoRead(null);
  const accounts = [...currentAccounts()].filter(
    ([source]) => !sources || sources.includes(source),
  );
  const marked = await Promise.all(
    accounts.map(async ([source, key]): Promise<Array<[string, string]>> => {
      try {
        await noticeSources.get(source)?.markAllRead?.(key);
        return [[source, key]];
      } catch (error) {
        saveNotificationRefresh(source, key, errorText(error));
        return [];
      }
    }),
  );
  markNotificationRowsRead(null, marked.flat());
  return publishNotificationState();
}

export function setNotificationSnooze(until: string | null): NotificationState {
  const db = database();
  if (until === null)
    db.prepare('DELETE FROM workspace_settings WHERE key = ?').run(NOTIFICATIONS_SNOOZE_KEY);
  else
    db.prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)').run(
      NOTIFICATIONS_SNOOZE_KEY,
      until,
    );
  return publishNotificationState();
}
