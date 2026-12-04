import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { WebContents } from 'electron';
import { z } from 'zod';
import { hostPorts } from '../../../core/ports';
import {
  clearShsmuSession,
  flushShsmuSession,
  getShsmuSession,
  openShsmuLoginWindow as openLoginWindow,
  shsmuRequest,
  ShsmuAuthError,
} from '../../campus';
import type { ShsmuLesson, ShsmuTerm } from '../contract';
import { resolveTerm, termBounds } from '../../term';

export { currentTerm, resolveTerm, termBounds } from '../../term';

const ORIGIN = 'https://jwstu.shsmu.edu.cn';
const CALENDAR_PAGE = `${ORIGIN}/PaiKeCalendar/PaiKeCalendarIndex`;
const CALENDAR_API = `${ORIGIN}/PaiKeCalendar/TeachingCalendarGetData`;
const CURRICULUM_API = `${ORIGIN}/Home/GetCurriculumTable`;
const MAX_LINKS = 5;
// 教学系统自己的页面用这个 Accept 头拿 JSON，其余请求头也保持一致。
const JSON_ACCEPT = 'application/json, text/javascript, */*; q=0.01';

const calendarResponseSchema = z.object({
  List: z.array(z.record(z.string(), z.unknown())).nullable(),
});

export function parseDotnetDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const dotnet = /\/Date\((-?\d+)(?:[+-]\d{4})?\)\//.exec(value);
  if (dotnet) {
    const date = new Date(Number(dotnet[1]) + 8 * 60 * 60_000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  }
  const date = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  return date ? `${date[1]}-${date[2]}-${date[3]}` : null;
}

export function parseClock(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clock = /(?:^|\s)(\d{1,2}):(\d{2})(?::\d{2})?/.exec(value);
  if (!clock) return null;
  const hour = Number(clock[1]);
  const minute = Number(clock[2]);
  if (hour > 23 || minute > 59) return null;
  return `${`${hour}`.padStart(2, '0')}:${clock[2]}`;
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const plain = load(`<div>${value}</div>`).text().replace(/\s+/g, ' ').trim();
  return plain || null;
}

function pick(record: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== null && value !== undefined && value !== '') return value;
  }
  return undefined;
}

function lessonLinks(record: Record<string, unknown>) {
  const links: Array<{ title: string; url: string }> = [];
  for (let index = 1; index <= MAX_LINKS; index++) {
    const url = text(record[`Link${index}`]);
    if (!url || !/^https?:\/\//.test(url)) continue;
    if (links.some((link) => link.url === url)) continue;
    links.push({ title: text(record[`Title${index}`]) ?? '课程资料', url });
  }
  return links;
}

function lessonId(lesson: Omit<ShsmuLesson, 'id'>): string {
  return createHash('sha1')
    .update(
      [
        lesson.date,
        lesson.courseName,
        lesson.topic ?? '',
        lesson.content ?? '',
        lesson.teacher ?? '',
        lesson.startTime ?? '',
        lesson.endTime ?? '',
        lesson.classroom ?? '',
        lesson.links.map((link) => link.url).join(','),
      ].join('|'),
    )
    .digest('hex')
    .slice(0, 20);
}

/** 教学日历接口的字段集合没有公开文档，这里只读取社区工具验证过的字段。 */
export function parseCalendarRecords(records: Record<string, unknown>[]): ShsmuLesson[] {
  const lessons = new Map<string, ShsmuLesson>();
  for (const record of records) {
    const date = parseDotnetDate(pick(record, 'ClassDate', 'WeekStartTime'));
    const courseName = text(pick(record, 'CourseName'));
    if (!date || !courseName) continue;
    const lesson: Omit<ShsmuLesson, 'id'> = {
      schoolYear: '',
      semester: '',
      date,
      courseName,
      topic: text(pick(record, 'Topical')),
      content: text(pick(record, 'CoursesContent')),
      teacher: text(pick(record, 'ApplyName', 'Teacher', 'TeacherName')),
      startTime: parseClock(pick(record, 'StartTime', 'ClassStartTime', 'StartTimeName')),
      endTime: parseClock(pick(record, 'EndTime', 'ClassEndTime', 'EndTimeName')),
      classroom: text(pick(record, 'Classroom', 'ClassroomName')),
      links: lessonLinks(record),
    };
    const id = lessonId(lesson);
    lessons.set(id, { ...lesson, id });
  }
  return [...lessons.values()];
}

/** `Home/GetCurriculumTable` 的每条记录带真实起止时间与教室，优先级高于教学日历。 */
export function parseCurriculumRecords(records: Record<string, unknown>[]): ShsmuLesson[] {
  const lessons = new Map<string, ShsmuLesson>();
  for (const record of records) {
    const courseName = text(pick(record, 'Curriculum', 'CourseName'));
    const start = pick(record, 'Start');
    if (!courseName || typeof start !== 'string') continue;
    const day = /^(\d{4}-\d{2}-\d{2})/.exec(start.trim());
    if (!day) continue;
    const begin = parseClock(start.replace('T', ' '));
    const end = parseClock(String(pick(record, 'End') ?? '').replace('T', ' '));
    const lesson: Omit<ShsmuLesson, 'id'> = {
      schoolYear: '',
      semester: '',
      date: day[1]!,
      courseName,
      topic: null,
      content: text(pick(record, 'CurriculumType')),
      teacher: text(pick(record, 'Teacher', 'TeacherName')),
      startTime: begin,
      endTime: end,
      classroom:
        text(pick(record, 'Classroom'))
          ?.replace(/&nbsp;/g, ' ')
          .trim() || null,
      links: lessonLinks(record),
    };
    const id = lessonId(lesson);
    lessons.set(id, { ...lesson, id });
  }
  return [...lessons.values()];
}

export function parseCalendarResponse(body: string, term: ShsmuTerm): ShsmuLesson[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error('交医教学日历返回了无法解析的数据');
  }
  const result = calendarResponseSchema.parse(parsed);
  return parseCalendarRecords(result.List ?? []).map((lesson) => ({ ...lesson, ...term }));
}

export async function fetchCalendar(term: ShsmuTerm): Promise<ShsmuLesson[]> {
  const bounds = termBounds(term);
  const query = new URLSearchParams({
    start: bounds.start,
    end: bounds.end,
    Grade: '',
    SchoolYear: term.schoolYear,
    Semester: term.semester,
  });
  const body = await shsmuRequest(await getShsmuSession(), `${CALENDAR_API}?${query}`, {
    service: '交医教学信息系统',
    loginError: '交医登录已失效，请重新登录',
    headers: {
      'X-Requested-With': 'XMLHttpRequest',
      Referer: CALENDAR_PAGE,
    },
  });
  // 未登录时接口返回 200 空响应，不会给出可读的错误。
  if (!body.trim()) throw new ShsmuAuthError('交医登录已失效，请重新登录');
  return parseCalendarResponse(body, term);
}

export function parseCurriculumResponse(body: string, term: ShsmuTerm): ShsmuLesson[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error('交医课表返回了无法解析的数据');
  }
  const result = calendarResponseSchema.parse(parsed);
  return parseCurriculumRecords(result.List ?? []).map((lesson) => ({ ...lesson, ...term }));
}

/** 优先用带真实时间的课表接口；该学期没有排课时退回教学日历（含教学活动）。 */
export async function fetchCurriculum(term: ShsmuTerm): Promise<ShsmuLesson[]> {
  const bounds = termBounds(term);
  const query = new URLSearchParams({ Start: bounds.start, End: bounds.end });
  const body = await shsmuRequest(await getShsmuSession(), `${CURRICULUM_API}?${query}`, {
    service: '交医教学信息系统',
    loginError: '交医登录已失效，请重新登录',
    headers: {
      Accept: JSON_ACCEPT,
      'X-Requested-With': 'XMLHttpRequest',
      Referer: `${ORIGIN}/Home`,
    },
  });
  if (!body.trim()) throw new ShsmuAuthError('交医登录已失效，请重新登录');
  return parseCurriculumResponse(body, term);
}

export async function fetchTimetable(term: ShsmuTerm): Promise<ShsmuLesson[]> {
  try {
    const lessons = await fetchCurriculum(term);
    if (lessons.length > 0) return lessons;
  } catch (error) {
    // 登录失效要立刻交给上层处理；其余失败退回教学日历，别让一次接口变更清空课表。
    if (error instanceof ShsmuAuthError) throw error;
  }
  return fetchCalendar(term);
}

export function getShsmuTimetableState(input?: Partial<ShsmuTerm>) {
  const term = resolveTerm(input);
  const row = hostPorts()
    .database()
    .prepare(
      'SELECT last_synced_at FROM shsmu_timetable_sync WHERE school_year = ? AND semester = ?',
    )
    .get(term.schoolYear, term.semester) as { last_synced_at: string } | undefined;
  const startRow = hostPorts()
    .database()
    .prepare(
      'SELECT semester_start FROM shsmu_timetable_start WHERE school_year = ? AND semester = ?',
    )
    .get(term.schoolYear, term.semester) as { semester_start: string } | undefined;
  const count = hostPorts()
    .database()
    .prepare(
      'SELECT COUNT(*) AS count FROM shsmu_timetable_lessons WHERE school_year = ? AND semester = ?',
    )
    .get(term.schoolYear, term.semester) as { count: number };
  return {
    ...term,
    lastSyncedAt: row?.last_synced_at ?? null,
    semesterStart: startRow?.semester_start ?? null,
    count: count.count,
  };
}

export function setShsmuSemesterStart(input: ShsmuTerm & { value: string }) {
  const term = resolveTerm(input);
  hostPorts()
    .database()
    .prepare(
      `INSERT INTO shsmu_timetable_start (school_year, semester, semester_start)
       VALUES (?, ?, ?)
       ON CONFLICT(school_year, semester) DO UPDATE SET semester_start = excluded.semester_start`,
    )
    .run(term.schoolYear, term.semester, input.value);
}

export async function disconnectShsmu() {
  try {
    await clearShsmuSession();
    return { ok: true as const };
  } catch (error) {
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

interface LessonRow {
  id: string;
  school_year: string;
  semester: string;
  class_date: string;
  course_name: string;
  topic: string | null;
  content: string | null;
  teacher: string | null;
  start_time: string | null;
  end_time: string | null;
  classroom: string | null;
  links: string;
}

const LESSON_COLUMNS = `id, school_year, semester, class_date, course_name, topic, content,
       teacher, start_time, end_time, classroom, links`;

function toLesson(row: LessonRow): ShsmuLesson {
  return {
    id: row.id,
    schoolYear: row.school_year,
    semester: row.semester,
    date: row.class_date,
    courseName: row.course_name,
    topic: row.topic,
    content: row.content,
    teacher: row.teacher,
    startTime: row.start_time,
    endTime: row.end_time,
    classroom: row.classroom,
    links: z.array(z.object({ title: z.string(), url: z.string() })).parse(JSON.parse(row.links)),
  };
}

export function listShsmuLessons(input?: Partial<ShsmuTerm>): ShsmuLesson[] {
  const term = resolveTerm(input);
  const rows = hostPorts()
    .database()
    .prepare(
      `SELECT ${LESSON_COLUMNS}
       FROM shsmu_timetable_lessons
       WHERE school_year = ? AND semester = ?
       ORDER BY class_date, start_time, course_name`,
    )
    .all(term.schoolYear, term.semester) as LessonRow[];
  return rows.map(toLesson);
}

/** 只读本地缓存，按日期区间查课；缺同步记录时用 warnings 告诉调用方数据不完整。 */
export function queryShsmuSchedule(
  input: { startDate: string; endDate: string } & Partial<ShsmuTerm>,
) {
  const term = resolveTerm(input);
  const rows = hostPorts()
    .database()
    .prepare(
      `SELECT ${LESSON_COLUMNS}
       FROM shsmu_timetable_lessons
       WHERE school_year = ? AND semester = ? AND class_date BETWEEN ? AND ?
       ORDER BY class_date, start_time, course_name`,
    )
    .all(term.schoolYear, term.semester, input.startDate, input.endDate) as LessonRow[];
  const state = getShsmuTimetableState(term);
  const bounds = termBounds(term);
  const warnings: string[] = [];
  if (!state.lastSyncedAt) warnings.push('该学期课表尚未同步，请提示用户到交医课表页面点击同步');
  if (input.startDate < bounds.start || input.endDate > bounds.end) {
    warnings.push('查询范围超出该学期，范围外的日期没有课表数据');
  }
  return {
    ...term,
    timezone: 'Asia/Shanghai',
    items: rows.map(toLesson),
    coverage: {
      syncedAt: state.lastSyncedAt,
      complete: state.lastSyncedAt !== null && warnings.length === 0,
      warnings,
    },
  };
}

export async function syncShsmuTimetable(input?: Partial<ShsmuTerm>) {
  const term = resolveTerm(input);
  try {
    const lessons = await fetchTimetable(term);
    const database = hostPorts().database();
    database.transaction(() => {
      database
        .prepare('DELETE FROM shsmu_timetable_lessons WHERE school_year = ? AND semester = ?')
        .run(term.schoolYear, term.semester);
      const insert = database.prepare(
        `INSERT INTO shsmu_timetable_lessons
           (id, school_year, semester, class_date, course_name, topic, content, teacher,
            start_time, end_time, classroom, links)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const lesson of lessons)
        insert.run(
          lesson.id,
          term.schoolYear,
          term.semester,
          lesson.date,
          lesson.courseName,
          lesson.topic,
          lesson.content,
          lesson.teacher,
          lesson.startTime,
          lesson.endTime,
          lesson.classroom,
          JSON.stringify(lesson.links),
        );
      database
        .prepare(
          `INSERT INTO shsmu_timetable_sync (school_year, semester, last_synced_at)
           VALUES (?, ?, ?)
           ON CONFLICT(school_year, semester) DO UPDATE SET last_synced_at = excluded.last_synced_at`,
        )
        .run(term.schoolYear, term.semester, new Date().toISOString());
    })();
    return { ok: true as const };
  } catch (error) {
    if (error instanceof ShsmuAuthError)
      return { ok: false as const, error: error.message, reason: 'auth' as const };
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function connectShsmu(sender: WebContents) {
  try {
    const result = await openShsmuLoginWindowForSender(sender);
    if (!result.ok) return { ok: false as const, error: result.error };
    return { ok: true as const };
  } catch (error) {
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function openShsmuLoginWindowForSender(sender: WebContents) {
  return openLoginWindow({
    sender,
    title: '登录交医教学信息系统',
    url: `${ORIGIN}/`,
    reached: (url) => {
      try {
        const target = new URL(url);
        return target.hostname === 'jwstu.shsmu.edu.cn' && !target.pathname.startsWith('/Login');
      } catch {
        return false;
      }
    },
    // 未登录时日历页返回 500，成功才是 200。
    probe: async () => {
      await shsmuRequest(await getShsmuSession(), CALENDAR_PAGE, {
        service: '交医教学信息系统',
        loginError: '交医登录已失效，请重新登录',
        headers: { Referer: `${ORIGIN}/` },
      });
      await flushShsmuSession();
    },
    retryProbe: true,
  });
}
