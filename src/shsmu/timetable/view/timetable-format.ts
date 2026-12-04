import { addDays, dayMilliseconds, mondayOf, startOfDay } from '../../../ui/lib/dates';
import type { ShsmuTerm } from '../contract';

/** 教学周以开学日期所在自然周（周一至周日）为第 1 周。 */
export function parseDateKey(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year!, month! - 1, day!);
}

export function termLabel(term: ShsmuTerm): string {
  return `${term.schoolYear} ${term.semester === '1' ? '秋季学期' : '春季学期'}`;
}

export function termKey(term: ShsmuTerm): string {
  return `${term.schoolYear}|${term.semester}`;
}

export function termOptions(current: ShsmuTerm): ShsmuTerm[] {
  const start = Number(current.schoolYear.slice(0, 4));
  const options: ShsmuTerm[] = [current];
  let year = start;
  let semester = current.semester;
  while (options.length < 4) {
    if (semester === '1') {
      semester = '2';
      year -= 1;
    } else semester = '1';
    options.push({ schoolYear: `${year}-${year + 1}`, semester });
  }
  return options;
}

export function formatSyncTime(value: string | null): string {
  if (!value) return '尚未同步';
  return `同步于 ${new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))}`;
}

export function weekOfDate(semesterStart: string, date: Date): number {
  const start = mondayOf(parseDateKey(semesterStart));
  const day = mondayOf(date);
  return Math.floor((day.getTime() - start.getTime()) / dayMilliseconds / 7) + 1;
}

export function weekStartDate(semesterStart: string, week: number): Date {
  return addDays(mondayOf(parseDateKey(semesterStart)), (week - 1) * 7);
}

/** 开学日期只负责周次换算，不允许选到未来。 */
export function clampWeek(week: number): number {
  return Math.min(Math.max(week, 1), 30);
}

export function isSameDay(a: Date, b: Date): boolean {
  return startOfDay(a).getTime() === startOfDay(b).getTime();
}
