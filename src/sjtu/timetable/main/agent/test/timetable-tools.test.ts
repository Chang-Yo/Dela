import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestTeachingScript } from '../../../../campus/runtime';
import { timetableCommands } from '../skill/scripts/commands';

vi.mock('../../store', async () => {
  const { z } = await import('zod');
  return {
    scheduleQuerySchema: z.object({}).passthrough(),
    querySchedule: vi.fn(),
  };
});

import { querySchedule } from '../../store';

const schedule = vi.mocked(querySchedule);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('query_schedule', () => {
  it('interprets YYYY-MM-DD pairs as Shanghai-timezone whole days', async () => {
    schedule.mockReturnValue({
      semester: '2026-2027-1',
      timezone: 'Asia/Shanghai',
      items: [],
      coverage: { courseSyncedAt: '2026-09-20T00:00:00.000Z', complete: true, warnings: [] },
    });
    const result = (await timetableCommands.query_schedule.execute({
      startDate: '2026-09-28',
      endDate: '2026-09-28',
    })) as {
      freshness: unknown;
      coverage: { scope: string; complete: boolean };
    };
    // 上海时区 2026-09-28 全天 = UTC [09-27T16:00, 09-28T16:00)。
    expect(schedule).toHaveBeenCalledWith({
      startAt: '2026-09-27T16:00:00.000Z',
      endAt: '2026-09-28T16:00:00.000Z',
    });
    expect(result.freshness).toEqual({ kind: 'cached', syncedAt: '2026-09-20T00:00:00.000Z' });
    expect(result.coverage).toEqual({
      scope: 'cached_lessons:2026-2027-1',
      complete: true,
    });
  });

  it('rejects mixed, missing or unordered time inputs at the schema layer', () => {
    // schema 校验失败同步抛出（registry 映射为 INVALID_INPUT）。
    expect(() =>
      timetableCommands.query_schedule.execute({
        startDate: '2026-09-28',
        endDate: '2026-09-29',
        startAt: '2026-09-27T16:00:00.000Z',
        endAt: '2026-09-28T16:00:00.000Z',
      }),
    ).toThrow('Use one range');
    expect(() => timetableCommands.query_schedule.execute({})).toThrow('startDate/endDate');
    expect(() => timetableCommands.query_schedule.execute({ startDate: '2026-09-28' })).toThrow(
      'Provide startDate and endDate together',
    );
    expect(() =>
      timetableCommands.query_schedule.execute({
        startDate: '2026-09-30',
        endDate: '2026-09-28',
      }),
    ).toThrow('endDate must be on or after startDate');
    expect(() =>
      timetableCommands.query_schedule.execute({
        startDate: '2026-02-30',
        endDate: '2026-03-01',
      }),
    ).toThrow('The date does not exist.');
  });
});

vi.mock('../../../../campus/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../campus/runtime')>()),
  requestTeachingScript: vi.fn(),
}));

it('queries the specified spring term and omits student data', async () => {
  vi.mocked(requestTeachingScript).mockResolvedValueOnce(
    JSON.stringify({
      xsxx: { xh: 'private' },
      kbList: [{ kcmc: '课程', xqj: '2', userModel: { id: 'private' } }],
    }),
  );
  const result = await timetableCommands.online_schedule.execute({ semester: '2025-2026-2' });
  expect(requestTeachingScript).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ body: expect.stringContaining('xnm=2025&xqm=12') }),
  );
  expect(result).toMatchObject({ items: [{ courseName: '课程', weekday: 2 }] });
  expect(JSON.stringify(result)).not.toContain('private');
});

it('matches the requested teaching week to official dates and rejects mismatched weeks', async () => {
  const body = JSON.stringify({
    zs: '4',
    kbList: [{ kcmc: '课', xqj: '3' }],
    rqazcList: [{ xqj: 3, rq: '2026-10-07' }],
  });
  vi.mocked(requestTeachingScript).mockResolvedValue(body);
  const week = { semester: '2026-2027-1', week: 4 };
  await expect(timetableCommands.online_schedule.execute(week)).resolves.toMatchObject({
    items: [{ date: '2026-10-07' }],
  });
  expect(requestTeachingScript).toHaveBeenCalledWith(
    expect.stringContaining('N2154'),
    expect.objectContaining({ body: expect.stringContaining('zs=4') }),
  );
  await expect(timetableCommands.online_schedule.execute({ ...week, week: 5 })).rejects.toThrow(
    '教学周',
  );
});
