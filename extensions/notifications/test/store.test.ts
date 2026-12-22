import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '@dela-agent/harness/testing';
import { hostPorts } from '@dela-agent/platform/ports';
import {
  markAllMessagesRead,
  markMessageRead,
  messagesModule,
  onNotificationArrival,
  systemNotifyItem,
  refreshMessages,
  registerNoticeSource,
  saveNotificationRefresh,
  upsertNotification,
  type NoticeSource,
} from '../../../host/messages';
import createNotifications from '..';
import { notificationState } from '../main/store';

const registerSettingsSearch = vi.fn();
const notificationsModule = createNotifications({ registerSettingsSearch });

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
      typeof href.page === 'string' ? { target: { url: 'https://example.org' } } : null,
    markRead: vi.fn<NonNullable<NoticeSource['markRead']>>(),
    markAllRead: vi.fn<NonNullable<NoticeSource['markAllRead']>>(async () => {}),
  } satisfies NoticeSource;
}

const alpha = fakeSource('alpha');
const beta = fakeSource('beta');
const own = fakeSource('own');
const direct = vi.fn<NonNullable<NoticeSource['local']>>();
registerNoticeSource({ ...own, local: direct });
registerNoticeSource(alpha);
registerNoticeSource(beta);

beforeEach(() => {
  vi.clearAllMocks();
  own.account.mockReturnValue(null);
  const db = new Database(':memory:');
  db.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  for (const table of messagesModule.schema!.tables) db.exec(table);
  provideTestHostPorts({ database: () => db as never });
  alpha.account.mockReturnValue('students');
  beta.account.mockReturnValue('owner');
});

describe('notification inbox', () => {
  it('shows a source only for its current account and hides unregistered sources', async () => {
    upsertNotification('canvas', 'owner', 'canvas:owner:1', '公告', '课程', '2026-09-17', {});
    beta.account.mockReturnValue(null);
    await refreshMessages();
    expect(alpha.refresh).toHaveBeenCalledWith('students', false);
    expect(notificationState().items.map((item) => item.id)).toEqual(['alpha:students:1']);

    alpha.account.mockReturnValue('someone-else');
    expect(notificationState().items).toHaveLength(0);
  });

  it('records a failed refresh and keeps the cached notifications', async () => {
    await refreshMessages();
    alpha.refresh.mockRejectedValueOnce(new Error('network unavailable'));
    await refreshMessages();
    const state = notificationState();
    expect(state.items.filter((item) => item.source === 'alpha')).toHaveLength(1);
    expect(state.refresh.alpha?.error).toBe('network unavailable');
  });

  it('keeps other sources visible when one credential cannot be read', async () => {
    alpha.account.mockImplementation(() => {
      throw new Error('decrypt failed');
    });
    await refreshMessages();
    expect(notificationState().items.map((item) => item.source)).toEqual(['beta']);
  });

  it('keeps a notification unread when the source fails to mark it', async () => {
    await refreshMessages();
    alpha.markRead.mockRejectedValueOnce(new Error('无法连接服务器'));
    await markMessageRead('alpha:students:1');
    expect(notificationState(['alpha']).unreadCount).toBe(1);
    await markMessageRead('alpha:students:1');
    expect(alpha.markRead).toHaveBeenLastCalledWith('alpha:students:1', 'students');
    expect(notificationState(['alpha']).unreadCount).toBe(0);
  });

  it('limits listing and mark-all to the selected sources', async () => {
    await refreshMessages();
    expect(notificationState(['alpha']).items.map((item) => item.source)).toEqual(['alpha']);
    await markAllMessagesRead(['alpha']);
    expect(beta.markAllRead).not.toHaveBeenCalled();
    expect(notificationState(['alpha']).unreadCount).toBe(0);
    expect(notificationState(['beta']).unreadCount).toBe(1);
  });

  it('merges live source items without copying them into the inbox and delegates reads', async () => {
    own.account.mockReturnValue('owner');
    direct.mockReturnValue({
      items: [
        {
          id: 'own:1',
          source: 'own',
          title: '待办',
          body: '',
          category: null,
          count: 1,
          createdAt: '2026-09-20',
          readAt: null,
          target: { url: 'https://example.org' },
          group: null,
        },
      ],
      lastSuccessAt: '2026-09-20',
      error: null,
    });
    await refreshMessages();
    expect(own.refresh).not.toHaveBeenCalled();
    expect(notificationState()).toMatchObject({ totalCount: 3, unreadCount: 3 });
    expect(notificationState().items[0]?.id).toBe('own:1');
    expect(notificationState(['alpha']).totalCount).toBe(1);
    expect(notificationState(['own']).refresh.own?.lastSuccessAt).toBe('2026-09-20');
    await markMessageRead('own:1');
    await markAllMessagesRead(['own']);
    expect(own.markRead).toHaveBeenCalledWith('own:1', 'owner');
    expect(own.markAllRead).toHaveBeenCalledWith('owner');
    expect(alpha.markAllRead).not.toHaveBeenCalled();
  });

  it('snoozing the inbox suppresses desktop alerts while still delivering events', async () => {
    const ipc = notificationsModule.ipc!;
    const receive = vi.fn();
    const stop = onNotificationArrival(receive);
    notificationsModule.register!();
    expect(registerSettingsSearch).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'message-alerts', section: 'notifications' }),
    );
    expect(registerSettingsSearch).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'snooze', section: 'notifications' }),
    );
    const notice = {
      source: 'alpha',
      id: 'alpha:students:1',
      title: '通知',
      href: { page: 'alpha' },
    };
    try {
      await ipc.call('refresh', undefined);
      const until = new Date(Date.now() + 60000).toISOString();
      expect(ipc.call('setSnooze', until)).toMatchObject({ snoozedUntil: until });
      systemNotifyItem(notice, '内容');
      expect(receive).toHaveBeenCalledWith(notice, '内容');
      expect(hostPorts().notifier.show).not.toHaveBeenCalled();
      ipc.call('setSnooze', null);
      systemNotifyItem(notice, '内容');
      expect(hostPorts().notifier.show).toHaveBeenCalledWith('通知', '内容', expect.any(Function));
    } finally {
      stop();
    }
  });
});
