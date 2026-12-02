import { createHash } from 'node:crypto';
import type { WebContents } from 'electron';
import { z } from 'zod';
import { hostPorts } from '../../../core/ports';
import {
  getShsmuSession,
  openShsmuLoginWindow as openLoginWindow,
  shsmuRequest,
  ShsmuAuthError,
} from '../../campus';
import { resolveTerm } from '../../term';
import type { ShsmuTerm } from '../../timetable/contract';
import type { ShsmuGradeItem } from '../contract';

const ORIGIN = 'https://jwstu.shsmu.edu.cn';
const SCORE_API = `${ORIGIN}/Score/GetStuYearScore`;
const JSON_ACCEPT = 'application/json, text/javascript, */*; q=0.01';

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function clean(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const plain = value.replace(/\s+/g, ' ').trim();
  return plain && plain.toLowerCase() !== 'null' ? plain : null;
}

function rowId(item: Omit<ShsmuGradeItem, 'id'>): string {
  return createHash('sha1')
    .update([item.courseName, item.semester, item.score ?? '', item.credit ?? ''].join('|'))
    .digest('hex')
    .slice(0, 20);
}

/**
 * `Score/GetStuYearScore` 返回一个用数字键分组的大对象：`1` 是可选学年列表、
 * `2` 是按学期分组的成绩行、`4` 是绩点文案。字段名照搬社区 iOS 客户端的解析。
 */
export function parseScoreResponse(
  body: string,
  term: ShsmuTerm,
): { years: string[]; gpa: string | null; items: ShsmuGradeItem[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error('交医成绩返回了无法解析的数据');
  }
  const root = z.record(z.string(), z.unknown()).parse(parsed);
  const years = Array.isArray(root['1'])
    ? root['1'].filter((year): year is string => typeof year === 'string' && year.trim() !== '')
    : [];
  const groups = Array.isArray(root['2']) ? root['2'] : [];
  const items = new Map<string, ShsmuGradeItem>();
  for (const group of groups) {
    if (!Array.isArray(group)) continue;
    for (const row of group) {
      if (!row || typeof row !== 'object') continue;
      const record = row as Record<string, unknown>;
      const semester = String(record.Semester ?? term.semester);
      if (semester !== term.semester) continue;
      const courseName = clean(record.CurriculumName);
      if (!courseName) continue;
      const item: Omit<ShsmuGradeItem, 'id'> = {
        schoolYear: term.schoolYear,
        semester: term.semester,
        courseName,
        score: toNumber(record.Score),
        grade: clean(record.AchievementGrade),
        credit: toNumber(record.Credit),
        examSituation: clean(record.ExaminationSituationStr),
      };
      items.set(rowId(item), { ...item, id: rowId(item) });
    }
  }
  return { years, gpa: clean(root['4']), items: [...items.values()] };
}

export async function fetchScores(
  term: ShsmuTerm,
): Promise<{ years: string[]; gpa: string | null; items: ShsmuGradeItem[] }> {
  const query = new URLSearchParams({ Grade: term.schoolYear, Semester: term.semester });
  const body = await shsmuRequest(await getShsmuSession(), `${SCORE_API}?${query}`, {
    service: '交医教学信息系统',
    loginError: '交医登录已失效，请重新登录',
    headers: {
      Accept: JSON_ACCEPT,
      'X-Requested-With': 'XMLHttpRequest',
      Referer: `${ORIGIN}/Home`,
    },
  });
  // 未登录时接口可能返回 200 空响应，与「这一学期没有成绩」区分开。
  if (!body.trim()) throw new ShsmuAuthError('交医登录已失效，请重新登录');
  return parseScoreResponse(body, term);
}

export function getShsmuGradeReport(input?: Partial<ShsmuTerm>) {
  const term = resolveTerm(input);
  const database = hostPorts().database();
  const rows = database
    .prepare(
      `SELECT id, school_year, semester, course_name, score, grade, credit, exam_situation
       FROM shsmu_grade_rows
       WHERE school_year = ? AND semester = ?
       ORDER BY course_name`,
    )
    .all(term.schoolYear, term.semester) as Array<{
    id: string;
    school_year: string;
    semester: '1' | '2';
    course_name: string;
    score: number | null;
    grade: string | null;
    credit: number | null;
    exam_situation: string | null;
  }>;
  const meta = database
    .prepare(
      'SELECT years, gpa, fetched_at FROM shsmu_grade_meta WHERE school_year = ? AND semester = ?',
    )
    .get(term.schoolYear, term.semester) as
    | { years: string; gpa: string | null; fetched_at: string }
    | undefined;
  return {
    ...term,
    years: meta ? (JSON.parse(meta.years) as string[]) : [],
    gpa: meta?.gpa ?? null,
    syncedAt: meta?.fetched_at ?? null,
    items: rows.map((row) => ({
      id: row.id,
      schoolYear: row.school_year,
      semester: row.semester,
      courseName: row.course_name,
      score: row.score,
      grade: row.grade,
      credit: row.credit,
      examSituation: row.exam_situation,
    })),
  };
}

export async function syncShsmuGrades(input?: Partial<ShsmuTerm>) {
  const term = resolveTerm(input);
  try {
    const { years, gpa, items } = await fetchScores(term);
    const database = hostPorts().database();
    database.transaction(() => {
      database
        .prepare('DELETE FROM shsmu_grade_rows WHERE school_year = ? AND semester = ?')
        .run(term.schoolYear, term.semester);
      const insert = database.prepare(
        `INSERT INTO shsmu_grade_rows
           (id, school_year, semester, course_name, score, grade, credit, exam_situation)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of items)
        insert.run(
          item.id,
          term.schoolYear,
          term.semester,
          item.courseName,
          item.score,
          item.grade,
          item.credit,
          item.examSituation,
        );
      database
        .prepare(
          `INSERT INTO shsmu_grade_meta (school_year, semester, years, gpa, fetched_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(school_year, semester) DO UPDATE SET
             years = excluded.years,
             gpa = excluded.gpa,
             fetched_at = excluded.fetched_at`,
        )
        .run(term.schoolYear, term.semester, JSON.stringify(years), gpa, new Date().toISOString());
    })();
    return { ok: true as const, count: items.length };
  } catch (error) {
    if (error instanceof ShsmuAuthError)
      return { ok: false as const, error: error.message, reason: 'auth' as const };
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function connectShsmuGrades(sender: WebContents) {
  try {
    const connected = await openShsmuGradeLogin(sender);
    if (!connected) return { ok: false as const, error: '未完成交医登录' };
    await syncShsmuGrades();
    return { ok: true as const };
  } catch (error) {
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function openShsmuGradeLogin(sender: WebContents) {
  const term = resolveTerm();
  return openLoginWindow({
    sender,
    title: '登录交医教学信息系统',
    url: `${ORIGIN}/Home`,
    reached: (url) => {
      try {
        const target = new URL(url);
        return target.host === 'jwstu.shsmu.edu.cn' && !target.pathname.startsWith('/Login');
      } catch {
        return false;
      }
    },
    probe: async () => {
      await fetchScores(term);
    },
    retryProbe: true,
  });
}
