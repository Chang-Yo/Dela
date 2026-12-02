import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shsmuTimetableDomain } from '../index';

vi.mock('../../api', async () => {
  const { z } = await import('zod');
  return {
    queryShsmuSchedule: vi.fn(() => ({
      schoolYear: '2026-2027',
      semester: '1',
      timezone: 'Asia/Shanghai',
      items: [],
      coverage: { syncedAt: '2026-09-20T00:00:00.000Z', complete: true, warnings: [] },
    })),
    shsmuTermSchema: z.object({ schoolYear: z.string(), semester: z.string() }),
  };
});

import { queryShsmuSchedule } from '../../api';

const schedule = vi.mocked(queryShsmuSchedule);

beforeEach(() => {
  vi.clearAllMocks();
});

const execute = (input: unknown) =>
  shsmuTimetableDomain.commands.query_shsmu_schedule.execute(input);

describe('query_shsmu_schedule', () => {
  it('passes the date range and cached freshness through', async () => {
    const result = (await execute({ startDate: '2026-09-28', endDate: '2026-10-04' })) as {
      freshness: unknown;
      coverage: { scope: string; complete: boolean };
      timezone: string;
    };
    expect(schedule).toHaveBeenCalledWith({ startDate: '2026-09-28', endDate: '2026-10-04' });
    expect(result.freshness).toEqual({ kind: 'cached', syncedAt: '2026-09-20T00:00:00.000Z' });
    expect(result.coverage).toMatchObject({
      scope: 'shsmu_cached_lessons:2026-2027-1',
      complete: true,
    });
    expect(result.timezone).toBe('Asia/Shanghai');
  });

  it('forwards an explicit term', async () => {
    await execute({
      startDate: '2026-02-20',
      endDate: '2026-02-22',
      schoolYear: '2025-2026',
      semester: '2',
    });
    expect(schedule).toHaveBeenCalledWith({
      startDate: '2026-02-20',
      endDate: '2026-02-22',
      schoolYear: '2025-2026',
      semester: '2',
    });
  });

  it('rejects reversed ranges, missing fields and stray keys', () => {
    expect(() => execute({ startDate: '2026-09-28', endDate: '2026-09-27' })).toThrow(
      /endDate 不能早于 startDate/,
    );
    expect(() => execute({ startDate: '2026-09-28' })).toThrow();
    expect(() =>
      execute({ startDate: '2026-09-28', endDate: '2026-10-04', schoolYear: '2026-2027' }),
    ).toThrow(/schoolYear 与 semester 必须成对提供/);
    expect(() =>
      execute({ startDate: '2026-09-28', endDate: '2026-10-04', semester: '1' }),
    ).toThrow(/schoolYear 与 semester 必须成对提供/);
    expect(() =>
      execute({ startDate: '2026-09-28', endDate: '2026-10-04', extra: true }),
    ).toThrow();
  });
});
