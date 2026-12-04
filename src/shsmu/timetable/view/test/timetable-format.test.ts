import { describe, expect, it } from 'vitest';
import {
  clampWeek,
  termKey,
  termLabel,
  termOptions,
  weekOfDate,
  weekStartDate,
} from '../timetable-format';

describe('weeks', () => {
  it('counts the week of the semester start as week 1', () => {
    // 2026-09-07 是周一。
    expect(weekOfDate('2026-09-07', new Date(2026, 8, 7))).toBe(1);
    expect(weekOfDate('2026-09-07', new Date(2026, 8, 13))).toBe(1);
    expect(weekOfDate('2026-09-07', new Date(2026, 8, 14))).toBe(2);
  });

  it('aligns the week to the natural Monday-Sunday week', () => {
    // 开学日期是周三，同周周一仍算第 1 周。
    expect(weekOfDate('2026-09-09', new Date(2026, 8, 7))).toBe(1);
    expect(weekOfDate('2026-09-09', new Date(2026, 8, 13))).toBe(1);
    expect(weekOfDate('2026-09-09', new Date(2026, 8, 14))).toBe(2);
  });

  it('returns the Monday that starts a teaching week', () => {
    expect(weekStartDate('2026-09-09', 1)).toEqual(new Date(2026, 8, 7));
    expect(weekStartDate('2026-09-09', 3)).toEqual(new Date(2026, 8, 21));
  });

  it('reports zero or negative weeks before the start', () => {
    expect(weekOfDate('2026-09-07', new Date(2026, 8, 1))).toBeLessThan(1);
  });

  it('clamps navigation to a sane teaching week range', () => {
    expect(clampWeek(0)).toBe(1);
    expect(clampWeek(12)).toBe(12);
    expect(clampWeek(99)).toBe(30);
  });
});

describe('terms', () => {
  it('labels and keys the two semesters', () => {
    expect(termLabel({ schoolYear: '2026-2027', semester: '1' })).toBe('2026-2027 秋季学期');
    expect(termKey({ schoolYear: '2026-2027', semester: '2' })).toBe('2026-2027|2');
  });

  it('walks back through earlier semesters including the previous school year', () => {
    const options = termOptions({ schoolYear: '2026-2027', semester: '1' });
    expect(options).toEqual([
      { schoolYear: '2026-2027', semester: '1' },
      { schoolYear: '2025-2026', semester: '2' },
      { schoolYear: '2025-2026', semester: '1' },
      { schoolYear: '2024-2025', semester: '2' },
    ]);
  });
});
