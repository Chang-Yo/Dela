import { z } from 'zod';
import { defineContract } from '@dela-agent/platform/contract';
import { selectionContextSchema } from '@dela-agent/platform/protocol/selection';

export const selectionContract = defineContract(
  'document-agent',
  {
    explainSelection: {
      input: z.object({
        requestId: z.uuid(),
        title: z.string().max(300),
        context: selectionContextSchema,
        entryId: z.string().min(1).max(32767).optional(),
      }),
      output: z.object({ text: z.string(), stopped: z.boolean() }),
    },
    cancelExplanation: { input: z.uuid(), output: z.void() },
  },
  { selectionExplanation: z.custom<{ requestId: string; text: string }>() },
);
