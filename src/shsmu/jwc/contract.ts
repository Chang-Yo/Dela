import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';

export const shsmuJwcSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  publishedAt: z.string(),
  summary: z.string(),
  url: z.string(),
});

export type ShsmuJwcSummary = z.output<typeof shsmuJwcSummarySchema>;

export const shsmuJwcNoticeSchema = z.object({
  id: z.string(),
  title: z.string(),
  publishedAt: z.string(),
  url: z.string(),
  html: z.string(),
});

export type ShsmuJwcNotice = z.output<typeof shsmuJwcNoticeSchema>;

export const shsmuJwcContract = defineContract('shsmu-jwc', {
  list: {
    input: z.object({ refresh: z.boolean().optional() }).optional(),
    output: z.array(shsmuJwcSummarySchema),
  },
  notice: {
    input: z.object({ url: z.string().url() }),
    output: shsmuJwcNoticeSchema,
  },
});

declare module '../../app/module' {
  interface NavTargets {
    'shsmu-jwc': { url?: string };
  }
}
