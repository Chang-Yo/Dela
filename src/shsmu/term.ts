import type { ShsmuTerm } from './timetable/contract';

/** 交医按学年 + 学期组织数据：秋季学期跨年，春季学期在同一学年内。 */
export function currentTerm(now = new Date()): ShsmuTerm {
  const shanghai = new Date(now.getTime() + 8 * 60 * 60_000);
  const year = shanghai.getUTCFullYear();
  const month = shanghai.getUTCMonth() + 1;
  if (month >= 9) return { schoolYear: `${year}-${year + 1}`, semester: '1' };
  if (month === 1) return { schoolYear: `${year - 1}-${year}`, semester: '1' };
  return { schoolYear: `${year - 1}-${year}`, semester: '2' };
}

export function resolveTerm(input?: Partial<ShsmuTerm>): ShsmuTerm {
  const current = currentTerm();
  return {
    schoolYear: input?.schoolYear ?? current.schoolYear,
    semester: input?.semester ?? current.semester,
  };
}

export function termBounds(term: ShsmuTerm): { start: string; end: string } {
  const start = Number(term.schoolYear.slice(0, 4));
  return term.semester === '1'
    ? { start: `${start}-09-01`, end: `${start + 1}-01-31` }
    : { start: `${start + 1}-02-01`, end: `${start + 1}-08-31` };
}
