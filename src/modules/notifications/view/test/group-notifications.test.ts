import { describe, expect, it } from 'vitest';
import type { NotificationItem } from '../../contract';
import { groupNotifications } from '../group-notifications';

function like(
  id: string,
  groupId: number,
  readAt: string | null,
  body = 'alice',
  count = 1,
): NotificationItem {
  return {
    id,
    source: 'todo',
    category: 'like',
    count,
    title: '我的帖子',
    body,
    createdAt: '2026-09-17T00:00:00.000Z',
    readAt,
    target: { page: 'todo', todoId: String(groupId) },
    group: `todo:${groupId}`,
  };
}

function reply(id: string, groupId: number): NotificationItem {
  return { ...like(id, groupId, null), category: 'reply' };
}

function ungrouped(id: string): NotificationItem {
  return { ...like(id, 0, null), category: null, group: null };
}

const READ = '2026-09-16T00:00:00.000Z';

describe('groupNotifications', () => {
  it('merges unread likes in one group into a group placed at its newest member', () => {
    const entries = groupNotifications([
      ungrouped('m'),
      like('a', 22, null, 'alice'),
      like('b', 22, null, 'bob'),
      like('c', 23, null, 'carol'),
    ]);
    expect(entries.map((entry) => entry.kind)).toEqual(['item', 'group', 'item']);
    const group = entries[1];
    expect(group?.kind === 'group' && group.items.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('never merges read likes into an unread group for the same group', () => {
    const entries = groupNotifications([
      like('a', 22, null),
      like('b', 22, READ),
      like('c', 22, null),
    ]);
    expect(entries.map((entry) => entry.kind)).toEqual(['group', 'item']);
    const group = entries[0];
    expect(group?.kind === 'group' && group.items.map((item) => item.id)).toEqual(['a', 'c']);
  });

  it('groups read likes among themselves and leaves unread ones alone', () => {
    const entries = groupNotifications([
      like('a', 22, READ),
      like('b', 22, READ),
      like('c', 22, null),
    ]);
    expect(entries.map((entry) => entry.kind)).toEqual(['group', 'item']);
  });

  it('keeps replies, mentions and ungrouped notices as individual items', () => {
    const entries = groupNotifications([
      reply('a', 22),
      reply('b', 22),
      { ...reply('c', 22), category: 'mention' },
      ungrouped('m'),
    ]);
    expect(entries.every((entry) => entry.kind === 'item')).toBe(true);
    expect(entries).toHaveLength(4);
  });
});
