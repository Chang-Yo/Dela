import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';

/** 交医教学日历按日期排课，同一天可能有多门课，不套用节次网格。 */
export const shsmuLessonSchema = z.object({
  id: z.string(),
  schoolYear: z.string(),
  semester: z.string(),
  date: z.string(),
  courseName: z.string(),
  topic: z.string().nullable(),
  content: z.string().nullable(),
  teacher: z.string().nullable(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  classroom: z.string().nullable(),
  links: z.array(z.object({ title: z.string(), url: z.string() })),
});

export type ShsmuLesson = z.output<typeof shsmuLessonSchema>;

export const shsmuTermSchema = z.object({
  schoolYear: z.string().regex(/^\d{4}-\d{4}$/),
  semester: z.enum(['1', '2']),
});

export type ShsmuTerm = z.output<typeof shsmuTermSchema>;

const termInput = shsmuTermSchema.partial().optional();

export const shsmuTimetableContract = defineContract('shsmu-timetable', {
  state: {
    input: termInput,
    output: z.object({
      schoolYear: z.string(),
      semester: z.enum(['1', '2']),
      lastSyncedAt: z.string().nullable(),
      semesterStart: z.string().nullable(),
      count: z.number(),
    }),
  },
  lessons: {
    input: termInput,
    output: z.array(shsmuLessonSchema),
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
  setSemesterStart: {
    input: shsmuTermSchema.extend({ value: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
    output: z.void(),
  },
  disconnect: {
    input: z.void(),
    output: z.object({ ok: z.boolean(), error: z.string().optional() }),
  },
});

declare module '../../app/module' {
  interface NavTargets {
    'shsmu-timetable': {};
  }
}
