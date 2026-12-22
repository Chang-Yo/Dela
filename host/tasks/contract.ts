import { z } from 'zod';
// 与 --cal-* 对应。颜色名会存进数据库，只能新增。
export const calendarColors = [
  'rose',
  'peach',
  'sand',
  'sage',
  'teal',
  'blue',
  'lilac',
  'slate',
] as const;

export type CalendarColor = (typeof calendarColors)[number];

// 待办只认三种状态（对应 iCalendar 的 NEEDS-ACTION、COMPLETED 与不写），来源的说法放进 statusLabel。
export type TodoStatus = 'open' | 'done' | 'unknown';

export const localDay = (value: string) => new Date(`${value}T00:00:00`);
const nextLocalMidnight = (instant: string) => {
  const date = new Date(instant);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
};
const dateText = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => localDay(value).getDate() === Number(value.slice(8)), '日期不存在');

// 三种时间互斥：截止对应 VTODO 的 DUE，时段与全天对应 VEVENT；全天的结束日算在内。
export const todoTimeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('due'), at: z.string().datetime() }).strict(),
  z
    .object({ kind: z.literal('span'), start: z.string().datetime(), end: z.string().datetime() })
    .strict()
    .refine(
      ({ start, end }) =>
        Date.parse(end) > Date.parse(start) && Date.parse(end) <= nextLocalMidnight(start),
      '时段的结束须晚于开始且在同一天，跨天请用全天',
    ),
  z
    .object({ kind: z.literal('allDay'), startDate: dateText, endDate: dateText })
    .strict()
    .refine(({ startDate, endDate }) => endDate >= startDate, '结束日期不能早于开始日期'),
]);
export type TodoTime = z.infer<typeof todoTimeSchema>;

/** 待办占据的时间区间（毫秒）。截止类起止同为截止时刻；全天按本地日期，止于结束日的次日零点。 */
export function todoTimeRange(time: TodoTime): [start: number, end: number] {
  if (time.kind === 'due') return [Date.parse(time.at), Date.parse(time.at)];
  if (time.kind === 'span') return [Date.parse(time.start), Date.parse(time.end)];
  const end = localDay(time.endDate);
  end.setDate(end.getDate() + 1);
  return [localDay(time.startDate).getTime(), end.getTime()];
}

/** 与 [startAt, endAt) 有交集，截止时刻恰为 startAt 也算；没有时间的待办只在不限范围时入选。 */
export function todoInRange(time: TodoTime | null, startAt?: string, endAt?: string): boolean {
  if (!startAt && !endAt) return true;
  if (!time) return false;
  const [start, end] = todoTimeRange(time);
  const from = startAt ? Date.parse(startAt) : -Infinity;
  return (time.kind === 'due' ? end >= from : end > from) && (!endAt || start < Date.parse(endAt));
}
export interface TodoGroup {
  id: string;
  label: string;
}
export interface TodoItem {
  id: string;
  /** 'personal' 或登记来源的 id。 */
  source: string;
  title: string;
  notes: string;
  time: TodoTime | null;
  status: TodoStatus;
  statusLabel?: string;
  completedAt: string | null;
  readAt: string | null;
  createdAt: string;
  color?: CalendarColor;
  group?: TodoGroup;
  url?: string;
  bodyHtml?: string;
  syncedAt?: string;
}
