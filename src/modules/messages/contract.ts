import type { NavTarget } from '../../app/module';

export type NotificationCategory = 'like' | 'reply' | 'mention' | 'message' | 'other';

export type NotificationTarget = NavTarget | { url: string };

export interface NotificationItem {
  id: string;
  source: string;
  category: NotificationCategory | null;
  count: number;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
  target: NotificationTarget;
  group: string | null;
}
