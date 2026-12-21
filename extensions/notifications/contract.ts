import { z } from 'zod';
import { defineContract } from '@dela-agent/platform/contract';
import type { NotificationItem, NotificationTarget } from '../../src/modules/messages/contract';

export type { NotificationItem, NotificationTarget };

export interface NotificationState {
  items: readonly NotificationItem[];
  totalCount: number;
  unreadCount: number;
  /** 仍在暂停期内时为到期时刻，否则为 null。 */
  snoozedUntil: string | null;
  refresh: Record<string, { lastSuccessAt: string | null; error: string | null }>;
}

const state = z.custom<NotificationState>();
const sources = z.array(z.string().min(1).max(40)).min(1).optional();

export const notificationsContract = defineContract(
  'notifications',
  {
    state: { input: sources, output: state },
    refresh: { input: z.undefined(), output: state },
    markRead: { input: z.string().min(1).max(1000), output: state },
    markAllRead: { input: sources, output: state },
    setSnooze: { input: z.string().datetime().nullable(), output: state },
    /** 新消息的系统提醒开关；关闭只停桌面通知，应用内列表不受影响。 */
    messageAlerts: { input: z.undefined(), output: z.boolean() },
    setMessageAlerts: { input: z.boolean(), output: z.boolean() },
  },
  {
    state,
    open: z.custom<{ id: string; target: NotificationTarget }>(),
  },
);

declare module '../../src/app/module' {
  interface NavTargets {
    notifications: {};
  }
}
