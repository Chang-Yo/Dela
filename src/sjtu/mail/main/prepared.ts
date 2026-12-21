import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { localDatabase } from '@dela/platform/data/local';

export const emailDraftSchema = z
  .object({
    to: z.array(z.email()).min(1).max(50),
    subject: z.string().max(500),
    text: z.string().max(1000000),
    attachments: z
      .array(z.looseObject({ type: z.string().min(1).max(64) }))
      .max(30)
      .default([]),
  })
  .strict();

export function prepareEmail(input: unknown) {
  const draft = emailDraftSchema.parse(input);
  if (draft.attachments.some((ref) => ref.type === 'mail'))
    throw new Error('附件必须引用文件或邮件附件，不能引用整封邮件');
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
