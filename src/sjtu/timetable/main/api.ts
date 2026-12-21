import { z } from 'zod';
import { hostPorts } from '@dela/platform/ports';
import { CampusAuthError, flushCampusSession, requestTeachingSchedule } from '../../campus';
import type { TimetableResult } from '../contract';
import { fetchGraduateTimetable } from './graduate';

export { listLessons, querySchedule, getTimetableState } from './store';

const rawLessonSchema = z
  .object({
    cdmc: z.string().optional(),
    jc: z.string().optional(),
    jcs: z.string().optional(),
    jxb_id: z.string().optional(),
    jxbmc: z.string().optional(),
    kch: z.string().optional(),
    kch_id: z.string().optional(),
    kcmc: z.string().optional(),
    xf: z.string().optional(),
    xkbz: z.string().optional(),
    xm: z.string().optional(),
    xqj: z.string().optional(),
    xqmc: z.string().optional(),
    zcd: z.string().optional(),
  })
  .passthrough();

const responseSchema = z
  .object({
    kbList: z.array(rawLessonSchema),
    rqazcList: z.array(z.unknown()).optional(),
  })
  .passthrough();

export function parseSemesterStart(values: readonly unknown[] | undefined): string | null {
  const dates = (values ?? [])
    .flatMap((value) => {
      const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
      return text.match(/20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}/g) ?? [];
    })
    .map((value) => {
      const [year, month, day] = value.split(/[-/.]/).map(Number);
      if (!year || !month || !day) return null;
      const date = new Date(year, month - 1, day);
      if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day)
        return null;
      return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day
        .toString()
        .padStart(2, '0')}`;
    })
    .filter((value): value is string => value !== null)
    .sort();
  return dates[0] ?? null;
}

function parsePeriods(value: string | undefined): { start: number; end: number; text: string } {
  const numbers = (value ?? '').match(/\d+/g)?.map(Number) ?? [];
  const start = numbers[0] ?? 1;
  const end = numbers.at(-1) ?? start;
  return {
    start: Math.min(20, Math.max(1, start)),
    end: Math.min(20, Math.max(start, end)),
    text: value?.trim() || `${start}-${end}节`,
  };
}

export function parseWeekNumbers(value: string | undefined): number[] {
  if (!value) return [];
  const odd = /单/.test(value);
  const even = /双/.test(value);
  const result = new Set<number>();
  for (const part of value.replace(/[周()（）单双]/g, '').split(/[,，、]/)) {
    const numbers = part.match(/\d+/g)?.map(Number) ?? [];
    if (numbers.length === 0) continue;
    const start = numbers[0]!;
    const end = numbers[1] ?? start;
    for (let week = start; week <= end && week <= 30; week += 1) {
      if ((odd && week % 2 === 0) || (even && week % 2 === 1)) continue;
      result.add(week);
    }
  }
  return [...result].sort((a, b) => a - b);
}

// 研究生在教学信息服务网能登录但课表为空，此时改读研究生教学信息平台。
async function fetchTimetableData(semester: string) {
  const parsed = responseSchema.safeParse(await requestTeachingSchedule(semester));
  if (!parsed.success) throw new Error('课表返回了无法识别的数据');
  const data = parsed.data;
  if (data.kbList.length === 0) {
    const graduate = await fetchGraduateTimetable(semester);
    if (graduate.lessons.length === 0)
      throw new Error('本科和研究生课表均为空，请确认学期；原有课表不会被清除');
    return graduate;
  }
  const lessons = data.kbList.flatMap((raw, index) => {
    const courseName = raw.kcmc?.trim();
    const weekday = Number(raw.xqj);
    if (!courseName || !Number.isInteger(weekday) || weekday < 1 || weekday > 7) return [];
    const periods = parsePeriods(raw.jcs || raw.jc);
    const weeksText = raw.zcd?.trim() || '周次未提供';
    const credits = raw.xf ? Number(raw.xf) : null;
    return [
      {
        semester,
        sourceId: raw.jxb_id || raw.kch_id || `${raw.kch ?? courseName}-${index}`,
        courseCode: raw.kch?.trim() || '',
        courseName,
        className: raw.jxbmc?.trim() || null,
        teacher: raw.xm?.trim() || null,
        campus: raw.xqmc?.trim() || null,
        classroom: raw.cdmc?.trim() || null,
        weekday,
        startPeriod: periods.start,
        endPeriod: periods.end,
        periodsText: raw.jc?.trim() || periods.text,
        weeksText,
        weekNumbers: JSON.stringify(parseWeekNumbers(raw.zcd)),
        credits: Number.isFinite(credits) ? credits : null,
        note: raw.xkbz?.trim() || null,
      },
    ];
  });
  if (lessons.length === 0) throw new Error('课表没有有效课程，原有课表不会被清除');
  return { lessons, semesterStart: parseSemesterStart(data.rqazcList) };
}

export async function syncTimetable(semester: string): Promise<TimetableResult> {
  try {
    const { lessons, semesterStart } = await fetchTimetableData(semester);
    await flushCampusSession();

    const db = hostPorts().database();
    const insert = db.prepare(
      `INSERT INTO timetable_lessons
       (semester, source_id, course_code, course_name, class_name, teacher, campus, classroom,
        weekday, start_period, end_period, periods_text, weeks_text, week_numbers, credits, note)
       VALUES (@semester, @sourceId, @courseCode, @courseName, @className, @teacher, @campus,
        @classroom, @weekday, @startPeriod, @endPeriod, @periodsText, @weeksText, @weekNumbers,
        @credits, @note)`,
    );
    const syncedAt = new Date().toISOString();
    db.transaction(() => {
      db.prepare('DELETE FROM timetable_lessons WHERE semester = ?').run(semester);
      for (const lesson of lessons) insert.run(lesson);
      db.prepare(
        `INSERT INTO timetable_sync (semester, last_synced_at, semester_start) VALUES (?, ?, ?)
         ON CONFLICT(semester) DO UPDATE SET
           last_synced_at = excluded.last_synced_at,
           semester_start = COALESCE(excluded.semester_start, timetable_sync.semester_start)`,
      ).run(semester, syncedAt, semesterStart);
    })();
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      ...(error instanceof CampusAuthError ? { reason: 'auth' as const } : {}),
    };
  }
}

export function setSemesterStart(semester: string, value: string) {
  // 手动补设学期日期时可能还没有同步记录，先落到空串以满足 NOT NULL。
  hostPorts()
    .database()
    .prepare(
      `INSERT INTO timetable_sync (semester, last_synced_at, semester_start) VALUES (?, '', ?)
       ON CONFLICT(semester) DO UPDATE SET semester_start = excluded.semester_start`,
    )
    .run(semester, value);
}
