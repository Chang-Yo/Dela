import { z } from 'zod';
import { querySchedule } from '../../../store';
import { coverage, freshness, tool } from '../../../../../../core/capabilities/domain-tools';

const semesterPattern = /^\d{4}-\d{4}-[123]$/;
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD for dates.')
  .refine((value) => {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year!, month! - 1, day!));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month! - 1 &&
      date.getUTCDate() === day
    );
  }, 'The date does not exist.');

const queryScheduleInput = z
  .object({
    semester: z.string().regex(semesterPattern).optional(),
    startDate: dateSchema.optional(),
    endDate: dateSchema.optional(),
    startAt: z.string().datetime().optional(),
    endAt: z.string().datetime().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasDates = value.startDate !== undefined || value.endDate !== undefined;
    const hasTimes = value.startAt !== undefined || value.endAt !== undefined;
    if (hasDates && hasTimes) {
      ctx.addIssue({
        code: 'custom',
        message: 'Use one range: dates or UTC timestamps.',
      });
      return;
    }
    if (!hasDates && !hasTimes) {
      ctx.addIssue({
        code: 'custom',
        message: 'Provide startDate/endDate or startAt/endAt.',
      });
      return;
    }
    if (hasDates) {
      if (value.startDate === undefined || value.endDate === undefined) {
        ctx.addIssue({ code: 'custom', message: 'Provide startDate and endDate together.' });
      } else if (value.endDate < value.startDate) {
        ctx.addIssue({ code: 'custom', message: 'endDate must be on or after startDate.' });
      }
    } else if (value.startAt === undefined || value.endAt === undefined) {
      ctx.addIssue({ code: 'custom', message: 'Provide startAt and endAt together.' });
    }
  });

/** YYYY-MM-DD 按上海时区（UTC+8）转 UTC ISO：start 为当日 00:00，end 为次日 00:00（含结束日全天）。 */
function shanghaiDayToUtc(date: string, edge: 'start' | 'end'): string {
  const [year, month, day] = date.split('-').map(Number);
  const utcMillis = Date.UTC(year!, month! - 1, day!) + (edge === 'end' ? 86400000 : 0);
  return new Date(utcMillis - 8 * 3600000).toISOString();
}

export const queryScheduleTool = tool(
  'Read cached classes by date range (inclusive, Asia/Shanghai) or UTC timestamps. Defaults to the current term. Check coverage for missing data.',
  queryScheduleInput,
  (input) => {
    const startAt =
      input.startDate !== undefined ? shanghaiDayToUtc(input.startDate, 'start') : input.startAt!;
    const endAt =
      input.endDate !== undefined ? shanghaiDayToUtc(input.endDate, 'end') : input.endAt!;
    const result = querySchedule({
      ...(input.semester ? { semester: input.semester } : {}),
      startAt,
      endAt,
    });
    return {
      semester: result.semester,
      timezone: result.timezone,
      items: result.items,
      freshness: freshness('cached', result.coverage.courseSyncedAt ?? undefined),
      coverage: coverage(
        `cached_lessons:${result.semester}`,
        result.coverage.complete,
        result.coverage.warnings,
      ),
    };
  },
);
