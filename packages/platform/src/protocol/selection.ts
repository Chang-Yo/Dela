import { z } from 'zod';

export const selectionContextSchema = z
  .object({
    quote: z.string().max(2000),
    before: z.string().max(1000),
    after: z.string().max(1000),
    truncated: z.boolean(),
  })
  .refine((value) => value.quote.length + value.before.length + value.after.length <= 2000);
export type SelectionContext = z.infer<typeof selectionContextSchema>;
export function selectionContext(before: string, quote: string, after: string): SelectionContext {
  const selected = quote.slice(0, 2000);
  const remaining = 2000 - selected.length;
  const left = Math.min(1000, before.length, Math.floor(remaining / 2));
  const right = Math.min(1000, after.length, remaining - left);
  const expandedLeft = Math.min(1000, before.length, remaining - right);
  return {
    quote: selected,
    before: expandedLeft ? before.slice(-expandedLeft) : '',
    after: after.slice(0, right),
    truncated: quote.length > selected.length,
  };
}
