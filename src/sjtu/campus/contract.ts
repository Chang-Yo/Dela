import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';

export type CampusLoginResult = { ok: true } | { ok: false; error: string };

export const semesterSchema = z.string().regex(/^\d{4}-\d{4}-[123]$/);

export function currentSemester(now = new Date()): string {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  if (month >= 9) return `${year}-${year + 1}-1`;
  if (month <= 2) return `${year - 1}-${year}-1`;
  if (month <= 7) return `${year - 1}-${year}-2`;
  return `${year - 1}-${year}-3`;
}

export const campusContract = defineContract('campus', {
  hasCookies: { input: z.undefined(), output: z.boolean() },
  login: { input: z.undefined(), output: z.custom<CampusLoginResult>() },
  logout: { input: z.undefined(), output: z.void() },
});
