import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';

export const jcourseContract = defineContract('jcourse', {
  connect: { input: z.string().trim().min(1).max(4096), output: z.void() },
});
