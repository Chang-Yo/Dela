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

import {
  currentTerm,
  parseCalendarRecords,
  parseCurriculumRecords,
  parseCurriculumResponse,
  parseCalendarResponse,
  parseClock,
  parseDotnetDate,
  resolveTerm,
  termBounds,
} from '../api';

describe('parseDotnetDate', () => {
  it('reads the .NET millisecond format in China time', () => {
    expect(parseDotnetDate(`/Date(${Date.UTC(2026, 10, 6)})/`)).toBe('2026-11-06');
  });

  it('accepts plain ISO dates and rejects other values', () => {
    expect(parseDotnetDate('2026-11-06T08:00:00')).toBe('2026-11-06');
    expect(parseDotnetDate('11/06/2026')).toBeNull();
    expect(parseDotnetDate(undefined)).toBeNull();
  });
});

describe('parseClock', () => {
  it('keeps only a clock time', () => {
    expect(parseClock('08:00-09:40')).toBe('08:00');
    expect(parseClock('13:30:00')).toBe('13:30');
    expect(parseClock('/Date(1793923200000)/')).toBeNull();
  });
});

describe('parseCalendarRecords', () => {
  it('maps the fields used by the teaching calendar and drops duplicates', () => {
    const record = {
      ClassDate: `/Date(${Date.UTC(2026, 10, 6)})/`,
      CourseName: '内科学',
      Topical: '心血管系统',
      CoursesContent: '<p>病例讨论</p>',
      ApplyName: '张老师',
      StartTime: '08:00',
      EndTime: '09:40',
      Link1: 'https://example.com/a.pptx',
      Title1: '课件',
      Link2: 'javascript:alert(1)',
    };
    const lessons = parseCalendarRecords([record, record]);
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({
      date: '2026-11-06',
      courseName: '内科学',
      topic: '心血管系统',
      content: '病例讨论',
      teacher: '张老师',
      startTime: '08:00',
      endTime: '09:40',
      links: [{ title: '课件', url: 'https://example.com/a.pptx' }],
    });
  });

  it('skips records without a date or course name', () => {
    expect(parseCalendarRecords([{ CourseName: '没有日期' }, { ClassDate: '/Date(0)/' }])).toEqual(
      [],
    );
  });
});

describe('parseCurriculumRecords', () => {
  const record = {
    Curriculum: '诊断学',
    CurriculumType: '理论课',
    Classroom: '东区教学楼 A203&nbsp;',
    Start: '2026-09-16T08:00:00',
    End: '2026-09-16T09:40:00',
    CourseCount: 2,
    MCSID: 'm1',
    CSID: 12,
    CurriculumID: 34,
    XXKMID: 'x1',
  };

  it('keeps the real start/end clock and classroom', () => {
    const lessons = parseCurriculumRecords([record]);
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({
      date: '2026-09-16',
      courseName: '诊断学',
      content: '理论课',
      startTime: '08:00',
      endTime: '09:40',
      classroom: '东区教学楼 A203',
    });
  });

  it('deduplicates identical blocks and skips records without usable times', () => {
    expect(parseCurriculumRecords([record, record])).toHaveLength(1);
    expect(
      parseCurriculumRecords([
        { Curriculum: '没有时间' },
        { Curriculum: '坏时间', Start: 'not-a-date' },
        { Start: '2026-09-16T08:00:00' },
      ]),
    ).toEqual([]);
  });

  it('parses a wrapped List response and attaches the term', () => {
    const body = JSON.stringify({ List: [record] });
    const lessons = parseCurriculumResponse(body, { schoolYear: '2026-2027', semester: '1' });
    expect(lessons[0]).toMatchObject({ schoolYear: '2026-2027', semester: '1' });
    expect(
      parseCurriculumResponse('{"List":[]}', { schoolYear: '2026-2027', semester: '1' }),
    ).toEqual([]);
    expect(() =>
      parseCurriculumResponse('not json', { schoolYear: '2026-2027', semester: '1' }),
    ).toThrow(/无法解析/);
  });
});

describe('terms', () => {
  it('derives the academic term from the Shanghai school calendar', () => {
    expect(currentTerm(new Date('2026-09-10T00:00:00+08:00'))).toEqual({
      schoolYear: '2026-2027',
      semester: '1',
    });
    expect(currentTerm(new Date('2027-01-15T00:00:00+08:00'))).toEqual({
      schoolYear: '2026-2027',
      semester: '1',
    });
    expect(currentTerm(new Date('2027-03-01T00:00:00+08:00'))).toEqual({
      schoolYear: '2026-2027',
      semester: '2',
    });
  });

  it('fills a partial term from the current one', () => {
    expect(resolveTerm({ semester: '2' })).toMatchObject({ semester: '2' });
    expect(resolveTerm({ schoolYear: '2025-2026' })).toMatchObject({ schoolYear: '2025-2026' });
  });

  it('covers each semester with a bounded date range', () => {
    expect(termBounds({ schoolYear: '2026-2027', semester: '1' })).toEqual({
      start: '2026-09-01',
      end: '2027-01-31',
    });
    expect(termBounds({ schoolYear: '2026-2027', semester: '2' })).toEqual({
      start: '2027-02-01',
      end: '2027-08-31',
    });
  });
});

describe('parseCalendarResponse', () => {
  it('attaches the requested term to every lesson', () => {
    const body = JSON.stringify({
      List: [{ ClassDate: '/Date(1793923200000)/', CourseName: '外科学' }],
    });
    const lessons = parseCalendarResponse(body, { schoolYear: '2026-2027', semester: '1' });
    expect(lessons[0]).toMatchObject({ schoolYear: '2026-2027', semester: '1' });
  });

  it('accepts an empty semester', () => {
    expect(
      parseCalendarResponse(JSON.stringify({ List: null }), {
        schoolYear: '2026-2027',
        semester: '2',
      }),
    ).toEqual([]);
  });

  it('rejects non-JSON responses', () => {
    expect(() =>
      parseCalendarResponse('<html></html>', { schoolYear: '2026-2027', semester: '1' }),
    ).toThrow('交医教学日历返回了无法解析的数据');
  });
});
