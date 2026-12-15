import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';

export const jcourseContract = defineContract('jcourse', {
  configured: { input: z.undefined(), output: z.boolean() },
  connect: { input: z.string().trim().min(1).max(4096), output: z.void() },
  disconnect: { input: z.undefined(), output: z.void() },
});
