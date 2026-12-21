import { z } from 'zod';
import { defineContract } from '@dela-agent/platform/contract';

export const pdfHighlightSchema = z.object({
  id: z.uuid(),
  text: z.string(),
  rects: z
    .array(
      z.object({
        page: z.number().int().positive(),
        x1: z.number().finite(),
        y1: z.number().finite(),
        x2: z.number().finite(),
        y2: z.number().finite(),
      }),
    )
    .min(1),
  tone: z.enum(['blue', 'yellow', 'orange', 'pink', 'green']),
  style: z.enum(['block', 'underline', 'squiggle']),
});
export type PdfHighlight = z.infer<typeof pdfHighlightSchema>;
const documentId = z.string().min(1).max(32767);
export const documentContract = defineContract('document', {
  highlights: { input: documentId, output: z.array(pdfHighlightSchema) },
  addHighlight: {
    input: z.object({ documentId, highlight: pdfHighlightSchema }),
    output: z.array(pdfHighlightSchema),
  },
  removeHighlight: {
    input: z.object({ documentId, id: z.uuid() }),
    output: z.array(pdfHighlightSchema),
  },
});
