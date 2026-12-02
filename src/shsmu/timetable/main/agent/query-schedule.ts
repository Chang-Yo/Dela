import { z } from 'zod';
import { queryShsmuSchedule } from '../api';
import { coverage, freshness, tool } from '../../../../core/capabilities/domain-tools';

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式为 YYYY-MM-DD')
  .refine((value) => {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year!, month! - 1, day!));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month! - 1 &&
      date.getUTCDate() === day
    );
  }, '日期不存在');

const termSchema = z.object({
  schoolYear: z.string().regex(/^\d{4}-\d{4}$/, '学年格式为 YYYY-YYYY，如 2026-2027'),
  semester: z.enum(['1', '2']),
});

const queryScheduleInput = z
  .object({
    startDate: dateSchema,
    endDate: dateSchema,
    schoolYear: termSchema.shape.schoolYear.optional(),
    semester: termSchema.shape.semester.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.endDate < value.startDate) {
      ctx.addIssue({ code: 'custom', message: 'endDate 不能早于 startDate' });
    }
    if ((value.schoolYear === undefined) !== (value.semester === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'schoolYear 与 semester 必须成对提供' });
    }
  });

export const queryScheduleTool = tool(
  '查询交医课表中指定日期范围内的课程（只读本地缓存，按 Asia/Shanghai 计算日期）。startDate/endDate 为 YYYY-MM-DD 且必须成对；schoolYear（YYYY-YYYY）与 semester（1 秋季 / 2 春季）可选，缺省按本机时钟取当前学期。该方法只覆盖已同步的学期，coverage.warnings 会说明未同步或超出学期范围的情况。',
  queryScheduleInput,
  (input) => {
    const result = queryShsmuSchedule({
      startDate: input.startDate,
      endDate: input.endDate,
      ...(input.schoolYear ? { schoolYear: input.schoolYear } : {}),
      ...(input.semester ? { semester: input.semester } : {}),
    });
    return {
      schoolYear: result.schoolYear,
      semester: result.semester,
      timezone: result.timezone,
      items: result.items,
      freshness: freshness('cached', result.coverage.syncedAt ?? undefined),
      coverage: coverage(
        `shsmu_cached_lessons:${result.schoolYear}-${result.semester}`,
        result.coverage.complete,
        result.coverage.warnings,
      ),
    };
  },
);
