import { emit } from '@dela-agent/platform/ports';
import { readMessages } from '../../../src/modules/messages';
import { notificationsContract, type NotificationState } from '../contract';
import { snoozedUntil } from './system';

export function notificationState(sources?: readonly string[]): NotificationState {
  const { items, local, totalCount, unreadCount, refresh } = readMessages(sources);
  return {
    items: [...items, ...local]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 200),
    totalCount: totalCount + local.length,
    unreadCount: unreadCount + local.filter((item) => !item.readAt).length,
    snoozedUntil: snoozedUntil(),
    refresh,
  };
}

export function publish() {
  const state = notificationState();
  emit(notificationsContract, 'state', state);
  return state;
}
