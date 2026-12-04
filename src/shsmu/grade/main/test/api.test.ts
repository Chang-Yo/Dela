import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: {},
  ipcMain: {},
  session: {},
  net: { request: vi.fn() },
}));
vi.mock('../../../campus', () => ({
  flushShsmuSession: vi.fn(),
  getShsmuSession: vi.fn(),
  openShsmuLoginWindow: vi.fn(),
  shsmuRequest: vi.fn(),
  ShsmuAuthError: class ShsmuAuthError extends Error {},
}));

import { parseScoreResponse } from '../api';

const term = { schoolYear: '2026-2027', semester: '1' as const };

describe('parseScoreResponse', () => {
  const body = JSON.stringify({
    '1': ['2025-2026', '2026-2027'],
    '2': [
      [
        {
          CurriculumName: '内科学',
          Score: 92,
          AchievementGrade: 'A',
          Credit: 3,
          ExaminationSituationStr: '考试',
          Semester: 1,
        },
        {
          CurriculumName: '外科学',
          Score: '85.5',
          AchievementGrade: null,
          Credit: '2',
          ExaminationSituationStr: '考查',
          Semester: 2,
        },
      ],
    ],
    '4': '平均绩点 3.72',
  });

  it('keeps only the requested semester and normalises optional fields', () => {
    const result = parseScoreResponse(body, term);
    expect(result.years).toEqual(['2025-2026', '2026-2027']);
    expect(result.gpa).toBe('平均绩点 3.72');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      courseName: '内科学',
      score: 92,
      grade: 'A',
      credit: 3,
      examSituation: '考试',
      semester: '1',
      schoolYear: '2026-2027',
    });
  });

  it('accepts numeric strings and tolerates missing groups', () => {
    const result = parseScoreResponse(
      JSON.stringify({
        '2': [[{ CurriculumName: '生理学', Score: '88', Credit: '2.5', Semester: 1 }]],
      }),
      term,
    );
    expect(result.years).toEqual([]);
    expect(result.gpa).toBeNull();
    expect(result.items[0]).toMatchObject({ score: 88, credit: 2.5, grade: null });
    expect(parseScoreResponse('{}', term)).toEqual({ years: [], gpa: null, items: [] });
  });

  it('rejects unparseable bodies', () => {
    expect(() => parseScoreResponse('<html>', term)).toThrow(/无法解析/);
  });
});
