import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { localDatabase } from '../../../core/data/local';
import { workspaceFileRefSchema } from '../../../modules/workspace/runtime';
import { canvasFileRefSchema } from '../../canvas/contract';

export const attachmentRefSchema = z.strictObject({
  type: z.literal('attachment'),
  messageId: z.number().int().positive().safe(),
  part: z.string().regex(/^\d+(?:\.\d+)*$/),
});

export const emailDraftSchema = z
  .object({
    to: z.array(z.email()).min(1).max(50),
    subject: z.string().max(500),
    text: z.string().max(1000000),
    attachments: z
      .array(z.union([workspaceFileRefSchema, canvasFileRefSchema, attachmentRefSchema]))
      .max(30)
      .default([]),
  })
  .strict();

export function prepareEmail(input: unknown) {
  const draft = emailDraftSchema.parse(input);
  const id = randomUUID();
  localDatabase()
    .prepare('INSERT INTO workspace_settings VALUES (?, ?)')
    .run(`mail-prepared:${id}`, JSON.stringify(draft));
  return {
    draftId: id,
    to: draft.to,
    subject: draft.subject,
    text: draft.text,
    attachments: draft.attachments,
    status: 'draft',
    sent: false,
  };
}

export function preparedRow(key: string) {
  const row = localDatabase()
    .prepare('SELECT value FROM workspace_settings WHERE key=?')
    .get(`mail-prepared:${key}`) as { value: string } | undefined;
  return row && (JSON.parse(row.value) as { sentAt?: string });
}

export function isPreparedSent(id: unknown): boolean {
  return Boolean(preparedRow(z.string().uuid().parse(id))?.sentAt);
}

/** Agent 准备的草稿发出后留下发送时间，聊天里的按钮据此不再允许重复发送。 */
export function markPreparedSent(id: unknown): void {
  const key = z.string().uuid().parse(id);
  localDatabase()
    .prepare("UPDATE workspace_settings SET value = json_set(value, '$.sentAt', ?) WHERE key=?")
    .run(new Date().toISOString(), `mail-prepared:${key}`);
}
