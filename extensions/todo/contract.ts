import { z } from 'zod';
import { defineContract } from '@dela-agent/platform/contract';
import { calendarColors } from '@dela-agent/ui/lib/calendar-colors';
import {
  localDay,
  todoTimeRange,
  todoTimeSchema,
  type TodoItem,
  type TodoTime,
} from '../../src/modules/tasks/contract';

export {
  todoInRange,
  todoTimeRange,
  todoTimeSchema,
  type TodoItem,
  type TodoTime,
  type TodoStatus,
} from '../../src/modules/tasks/contract';

export function todoTimeLabel(time: TodoTime | null): string {
  if (!time) return '未设时间';
  const day = (date: Date) => `${date.getMonth() + 1}月${date.getDate()}日`;
  const clock = (instant: string) =>
    new Date(instant).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  if (time.kind === 'due') return `截止 ${day(new Date(time.at))} ${clock(time.at)}`;
  if (time.kind === 'span')
    return `${day(new Date(time.start))} ${clock(time.start)}–${clock(time.end)}`;
  const start = day(localDay(time.startDate));
  return time.startDate === time.endDate
    ? `${start} 全天`
    : `${start} – ${day(localDay(time.endDate))} 全天`;
}

export interface TodoSourceState {
  id: string;
  label: string;
  openLabel?: string;
  connected: boolean;
  syncedAt: string | null;
  error: string | null;
}
export interface TodoState {
  items: TodoItem[];
  sources: TodoSourceState[];
  syncing: boolean;
}

export const todoSaveSchema = z
  .object({
    id: z.string().uuid().optional(),
    title: z.string().trim().min(1).max(200),
    notes: z.string().max(10000).optional(),
    time: todoTimeSchema.nullable().optional(),
    completed: z.boolean().optional(),
    color: z.enum(calendarColors).optional(),
  })
  .strict();
export type TodoSaveInput = z.input<typeof todoSaveSchema>;

const todoId = z.string().min(1).max(512);
const state = z.custom<TodoState>();

export const todoContract = defineContract(
  'todo',
  {
    state: { input: z.undefined(), output: state },
    refresh: { input: z.undefined(), output: state },
    save: { input: todoSaveSchema, output: state },
    remove: { input: todoId, output: state },
    markRead: { input: todoId, output: state },
  },
  { state },
);

/** 已连接来源里最早的同步时间，即清单中最旧的数据有多旧；有来源从未同步时为 null。 */
export function todoSyncedAt(state: TodoState): string | null {
  const times = state.sources.filter((source) => source.connected).map((source) => source.syncedAt);
  if (!times.length || times.includes(null)) return null;
  return times.sort()[0]!;
}

export function todoSyncError(state: TodoState): string | null {
  return state.sources.flatMap((source) => source.error ?? []).join('\n') || null;
}

export function todoStatusLabel(item: TodoItem): string {
  return item.statusLabel ?? { open: '未完成', done: '已完成', unknown: '待确认' }[item.status];
}

/** 只有截止类会逾期；时段与全天过去即结束，和已完成一样不再算待办。 */
export function todoOverdue(item: TodoItem, now: number): boolean {
  return item.status !== 'done' && item.time?.kind === 'due' && Date.parse(item.time.at) < now;
}

export function todoFinished(item: TodoItem, now: number): boolean {
  if (item.status === 'done') return true;
  return !!item.time && item.time.kind !== 'due' && todoTimeRange(item.time)[1] <= now;
}

declare module '../../src/app/module' {
  interface NavTargets {
    todo: { todoId?: string };
  }
}
