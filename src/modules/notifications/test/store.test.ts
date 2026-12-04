import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '../../../core/test/host-mock';
import { notificationsSchema } from '../data/schema';

vi.mock('../../todo', () => ({
  getTodoState: () => ({ items: [], sources: [], syncing: false }),
  todoSyncedAt: () => null,
  todoSyncError: () => null,
  todoNotifications: () => [],
  markTodoRead: vi.fn(),
}));
vi.mock('../main/system', () => ({
  armSystemNotifications: vi.fn(),
  showMessageNotice: vi.fn(),
  NOTIFICATIONS_SNOOZE_KEY: 'notifications-snoozed-until',
}));

import { showMessageNotice } from '../main/system';
import { markTodoRead } from '../../todo';
import {
  deliverNotification,
  onNotificationArrival,
  setNotificationSourceEnabled,
  systemNotifyItem,
  markAllNotificationsRead,
  markNotificationRead,
  notificationState,
  refreshNotifications,
  registerNoticeSource,
  saveNotificationRefresh,
  upsertNotification,
  type NoticeSource,
} from '../main/store';

function fakeSource(id: string) {
  return {
    id,
    account: vi.fn<() => string | null>(() => null),
    refresh: vi.fn(async (account: string) => {
      upsertNotification(
        id,
        account,
        `${id}:${account}:1`,
        '通知',
        '',
        '2026-09-17T00:00:00.000Z',
        {
          page: id,
        },
      );
      saveNotificationRefresh(id, account, null);
    }),
    link: (href: Record<string, unknown>) =>
      typeof href.page === 'string' ? { target: { page: 'todo' as const } } : null,
    markRead: vi.fn<NonNullable<NoticeSource['markRead']>>(),
    markAllRead: vi.fn<NonNullable<NoticeSource['markAllRead']>>(async () => {}),
  } satisfies NoticeSource;
}

const alpha = fakeSource('alpha');
const beta = fakeSource('beta');
registerNoticeSource(alpha);
registerNoticeSource(beta);

beforeEach(() => {
  vi.clearAllMocks();
  const db = new Database(':memory:');
  db.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  for (const table of notificationsSchema.tables) db.exec(table);
  provideTestHostPorts({ database: () => db as never });
  alpha.account.mockReturnValue('students');
  beta.account.mockReturnValue('owner');
});

describe('notification inbox', () => {
  it('shows a source only for its current account and hides unregistered sources', async () => {
    upsertNotification('canvas', 'owner', 'canvas:owner:1', '公告', '课程', '2026-09-17', {});
    beta.account.mockReturnValue(null);
    await refreshNotifications();
    expect(alpha.refresh).toHaveBeenCalledWith('students', false);
    expect(notificationState().items.map((item) => item.id)).toEqual(['alpha:students:1']);

    alpha.account.mockReturnValue('someone-else');
    expect(notificationState().items).toHaveLength(0);
  });

  it('records a failed refresh and keeps the cached notifications', async () => {
    await refreshNotifications();
    alpha.refresh.mockRejectedValueOnce(new Error('network unavailable'));
    await refreshNotifications();
    const state = notificationState();
    expect(state.items.filter((item) => item.source === 'alpha')).toHaveLength(1);
    expect(state.refresh.alpha?.error).toBe('network unavailable');
  });

  it('keeps other sources visible when one credential cannot be read', async () => {
    alpha.account.mockImplementation(() => {
      throw new Error('decrypt failed');
    });
    await refreshNotifications();
    expect(notificationState().items.map((item) => item.source)).toEqual(['beta']);
  });

  it('keeps a notification unread when the source fails to mark it', async () => {
    await refreshNotifications();
    alpha.markRead.mockRejectedValueOnce(new Error('无法连接服务器'));
    await markNotificationRead('alpha:students:1');
    expect(notificationState(['alpha']).unreadCount).toBe(1);
    await markNotificationRead('alpha:students:1');
    expect(alpha.markRead).toHaveBeenLastCalledWith('alpha:students:1', 'students');
    expect(notificationState(['alpha']).unreadCount).toBe(0);
  });

  it('limits listing and mark-all to the selected sources', async () => {
    await refreshNotifications();
    expect(notificationState(['alpha']).items.map((item) => item.source)).toEqual(['alpha']);
    await markAllNotificationsRead(['alpha']);
    expect(beta.markAllRead).not.toHaveBeenCalled();
    expect(notificationState(['alpha']).unreadCount).toBe(0);
    expect(notificationState(['beta']).unreadCount).toBe(1);
  });

  it('counts only notifications whose link still resolves', () => {
    upsertNotification('alpha', 'students', 'alpha:students:1', '能打开', '', '2026-09-17', {
      page: 'alpha',
    });
    // 跳转目标已失效的行不显示，列表、总数和未读数都不应把它算进去。
    upsertNotification('alpha', 'students', 'alpha:students:2', '打不开', '', '2026-09-16', {});
    const state = notificationState(['alpha']);
    expect(state.items.map((item) => item.id)).toEqual(['alpha:students:1']);
    expect(state.totalCount).toBe(1);
    expect(state.unreadCount).toBe(1);
  });
});

it('来源开关同时控制刷新、未读数、系统提醒和自动化广播，筛选只影响读取', async () => {
  const listener = vi.fn();
  const stop = onNotificationArrival(listener);
  try {
    await refreshNotifications();
    expect(setNotificationSourceEnabled({ source: 'alpha', enabled: false })).toMatchObject({
      sourceEnabled: { alpha: false, beta: true },
      unreadCount: 1,
    });
    alpha.refresh.mockClear();
    await refreshNotifications(true);
    expect(alpha.refresh).not.toHaveBeenCalled();
    const notice = {
      source: 'alpha',
      id: 'alpha:students:1',
      title: '消息',
      href: { page: 'alpha' },
    };
    systemNotifyItem(notice);
    expect(listener).not.toHaveBeenCalled();
    expect(showMessageNotice).not.toHaveBeenCalled();
    await markAllNotificationsRead();
    expect(alpha.markAllRead).not.toHaveBeenCalled();
    setNotificationSourceEnabled({ source: 'alpha', enabled: true });
    // 重开触发的补刷在后台跑：等它落地解除静默，后续通知才恢复提醒。
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(alpha.refresh).toHaveBeenCalledWith('students', true);
    expect(notificationState(['beta']).items.every((item) => item.source === 'beta')).toBe(true);
    expect(notificationState(['alpha']).unreadCount).toBe(1);
    systemNotifyItem(notice);
    expect(listener).toHaveBeenCalledOnce();
    expect(showMessageNotice).toHaveBeenCalledOnce();
  } finally {
    stop();
  }
});

it('关闭所有来源后仍能获取开关；待办不会绕过广播或已读限制', async () => {
  for (const source of ['todo', 'alpha', 'beta'])
    setNotificationSourceEnabled({ source, enabled: false });
  const state = await refreshNotifications(true);
  expect(state).toMatchObject({
    sourceEnabled: { todo: false, alpha: false, beta: false },
    items: [],
    refresh: {},
    unreadCount: 0,
  });
  const listener = vi.fn();
  const stop = onNotificationArrival(listener);
  try {
    deliverNotification(
      { source: 'todo', id: 'todo:1', title: '待办', href: {} },
      { page: 'todo' },
      '提醒',
    );
    await markNotificationRead('todo:1');
    await markAllNotificationsRead();
    expect(markTodoRead).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    expect(showMessageNotice).not.toHaveBeenCalled();
  } finally {
    stop();
  }
  expect(() => setNotificationSourceEnabled({ source: 'missing', enabled: true })).toThrow(
    '来源不存在',
  );
});

it('重开来源只补刷该来源，首批同步静默进列表，刷新成功后恢复提醒', async () => {
  const listener = vi.fn();
  const stop = onNotificationArrival(listener);
  try {
    // 已是开启状态时不补刷。
    alpha.refresh.mockClear();
    setNotificationSourceEnabled({ source: 'alpha', enabled: true });
    expect(alpha.refresh).not.toHaveBeenCalled();

    let releaseRefresh!: () => void;
    alpha.refresh.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseRefresh = resolve;
        }),
    );
    setNotificationSourceEnabled({ source: 'alpha', enabled: false });
    setNotificationSourceEnabled({ source: 'alpha', enabled: true });
    expect(alpha.refresh).toHaveBeenCalledWith('students', true);
    expect(beta.refresh).not.toHaveBeenCalled();
    expect(releaseRefresh).toBeTypeOf('function');

    // 补刷还在进行：新通知静默进列表（不弹桌面通知、不广播自动化）。
    const notice = {
      source: 'alpha',
      id: 'alpha:students:9',
      title: '静默批',
      href: { page: 'alpha' },
    };
    upsertNotification('alpha', 'students', notice.id, notice.title, '', '2026-09-18', notice.href);
    systemNotifyItem(notice);
    expect(listener).not.toHaveBeenCalled();
    expect(showMessageNotice).not.toHaveBeenCalled();
    expect(notificationState(['alpha']).items.map((item) => item.id)).toContain(notice.id);

    releaseRefresh();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    systemNotifyItem(notice);
    expect(listener).toHaveBeenCalledOnce();
    expect(showMessageNotice).toHaveBeenCalledOnce();
  } finally {
    stop();
  }
});

it('补刷失败不解除静默，之后的成功刷新才恢复', async () => {
  const listener = vi.fn();
  const stop = onNotificationArrival(listener);
  try {
    setNotificationSourceEnabled({ source: 'alpha', enabled: false });
    alpha.refresh.mockRejectedValueOnce(new Error('offline'));
    setNotificationSourceEnabled({ source: 'alpha', enabled: true });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(notificationState(['alpha']).refresh.alpha?.error).toBe('offline');

    const notice = {
      source: 'alpha',
      id: 'alpha:students:8',
      title: '离线批',
      href: { page: 'alpha' },
    };
    upsertNotification('alpha', 'students', notice.id, notice.title, '', '2026-09-18', notice.href);
    systemNotifyItem(notice);
    expect(listener).not.toHaveBeenCalled();

    await refreshNotifications();
    systemNotifyItem(notice);
    expect(listener).toHaveBeenCalledOnce();
  } finally {
    stop();
  }
});
