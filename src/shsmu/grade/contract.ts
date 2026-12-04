import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';
import { shsmuTermSchema } from '../timetable/contract';

/** 成绩单的一行：分数与等级可能只有其一，学分与考核方式同样可能缺失。 */
export const shsmuGradeItemSchema = z.object({
  id: z.string(),
  schoolYear: z.string(),
  semester: z.enum(['1', '2']),
  courseName: z.string(),
  score: z.number().nullable(),
  grade: z.string().nullable(),
  credit: z.number().nullable(),
  examSituation: z.string().nullable(),
});

export type ShsmuGradeItem = z.output<typeof shsmuGradeItemSchema>;

const termInput = shsmuTermSchema.partial().optional();

export const shsmuGradeContract = defineContract('shsmu-grade', {
  report: {
    input: termInput,
    output: z.object({
      schoolYear: z.string(),
      semester: z.enum(['1', '2']),
      years: z.array(z.string()),
      gpa: z.string().nullable(),
      syncedAt: z.string().nullable(),
      items: z.array(shsmuGradeItemSchema),
    }),
  },
  sync: {
    input: termInput,
    output: z.object({
      ok: z.boolean(),
      error: z.string().optional(),
      reason: z.literal('auth').optional(),
    }),
  },
  connect: {
    input: z.object({}).optional(),
    output: z.object({ ok: z.boolean(), error: z.string().optional() }),
  },
});

declare module '../../app/module' {
  interface NavTargets {
    'shsmu-grade': {};
  }
}
