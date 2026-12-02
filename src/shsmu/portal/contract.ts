import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';

export const shsmuPortalLinkSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  url: z.string(),
});

export type ShsmuPortalLink = z.output<typeof shsmuPortalLinkSchema>;

export const shsmuPortalContract = defineContract('shsmu-portal', {
  list: {
    input: z.void().optional(),
    output: z.array(shsmuPortalLinkSchema),
  },
  open: {
    input: z.object({ id: z.string() }),
    output: z.object({ ok: z.boolean(), error: z.string().optional() }),
  },
});

declare module '../../app/module' {
  interface NavTargets {
    'shsmu-portal': {};
  }
}
