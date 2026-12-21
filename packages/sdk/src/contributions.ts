import { z } from 'zod';

const id = z.string().min(1).max(512);
const date = z.iso.datetime({ offset: true });
const text = z.string().trim().min(1).max(4096);
export const notice = z.strictObject({
  id,
  title: text,
  body: z.string().max(65536),
  createdAt: date,
  params: z.unknown().optional(),
  readAt: date.nullish(),
  category: z.enum(['like', 'reply', 'mention', 'message', 'other']).nullish(),
  count: z.int().positive().optional(),
  group: id.optional(),
});
export const searchHit = z.strictObject({
  id,
  title: text,
  subtitle: text.nullish(),
  params: z.unknown().optional(),
});
export type AppSearchHit = z.infer<typeof searchHit>;
export const libraryEntry = z.strictObject({
  id,
  parentId: id.nullable(),
  kind: z.enum(['file', 'folder']),
  name: text,
  updatedAt: date.optional(),
  links: z
    .array(z.url({ protocol: /^https$/ }).max(4096))
    .max(8)
    .optional(),
});
export const taskGroup = z.strictObject({ id, label: text });
export const task = z.strictObject({
  externalId: id,
  title: text,
  time: z
    .discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('due'), at: date }),
      z
        .strictObject({ kind: z.literal('span'), start: date, end: date })
        .refine((v) => Date.parse(v.end) > Date.parse(v.start)),
      z
        .strictObject({ kind: z.literal('allDay'), startDate: z.iso.date(), endDate: z.iso.date() })
        .refine((v) => v.endDate >= v.startDate),
    ])
    .nullable(),
  status: z.enum(['open', 'done', 'unknown']),
  statusLabel: text.optional(),
  completedAt: date.nullable(),
  url: z.url({ protocol: /^https$/ }).optional(),
  bodyHtml: z.string().max(2_000_000).optional(),
  createdAt: date,
});
export type AppTask = z.infer<typeof task>;
export type AppTaskGroup = z.infer<typeof taskGroup>;
export type AppLibraryEntry = z.infer<typeof libraryEntry>;
export type AppNotice = z.infer<typeof notice>;
