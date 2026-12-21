import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { BackupError, present, recoveryFolders } from './backup.ts';
import { openBackup } from './inspect.ts';
import { recoverCanvas } from './canvas.ts';

const usage = `用法　pnpm recover:campus "<旧版 Dela 备份根目录>" "<已建空输出目录>"
只读取导出的备份，恢复旧项目引用的 Canvas 缓存和未发送的邮件草稿。
不登录账号，不发送邮件。导出的正文、附件和清单是明文，请使用私人目录。`;

const local = z.object({
  id: z.uuid(),
  recipientText: z.string(),
  subject: z.string(),
  text: z.string(),
  html: z.string(),
  files: z
    .array(
      z.object({
        name: z.string(),
        kind: z.enum(['attachment', 'inline']),
        data: z.string(),
      }),
    )
    .max(50),
});
const prepared = z.object({
  to: z.array(z.string()),
  subject: z.string(),
  text: z.string(),
  attachments: z.array(z.unknown()).optional(),
});

function recoverDrafts(db: DatabaseSync, data: string, output: string) {
  const directory = join(data, 'mail-drafts');
  const available = present(directory, 'directory');
  const indexed = new Set<string>();
  const drafts = join(output, '邮件草稿');
  let saved = 0;
  let missing = 0;
  function save(text: string, files: z.infer<typeof local>['files']) {
    const to = join(drafts, String(saved + missing + 1).padStart(4, '0'));
    mkdirSync(to, { recursive: true, mode: 0o700 });
    const options = { flag: 'wx', mode: 0o600 };
    // 附件一律以编号保存，不把草稿内的原文件名解释为路径，也不直接创建可执行文件。
    for (const [index, file] of files.entries()) {
      const bytes = Buffer.from(file.data, 'base64');
      if (bytes.toString('base64') !== file.data) throw new Error('附件内容不完整');
      const name = `附件-${index + 1}.bin`;
      writeFileSync(join(to, name), bytes, options);
      text += `\n${name}　${file.kind === 'inline' ? '内嵌图片' : '附件'}　${file.name}`;
    }
    writeFileSync(join(to, '草稿.txt'), text + '\n', options);
    saved++;
  }

  const rows = db.prepare(`SELECT key, value FROM workspace_settings
    WHERE key GLOB 'mail-draft:*' OR key GLOB 'mail-prepared:*' OR key GLOB 'email-draft:*' ORDER BY key`);
  for (const { key, value } of rows.iterate()) {
    if (String(key).startsWith('mail-draft:')) {
      indexed.add(String(key).slice('mail-draft:'.length));
      continue;
    }
    try {
      const record: unknown = JSON.parse(String(value));
      if (record && typeof record === 'object' && 'sentAt' in record && record.sentAt) continue;
      const draft = prepared.parse(record);
      const note = draft.attachments?.length ? '\n原邮件仅记录附件引用，请手动核对原件。' : '';
      save(
        `Agent 预备邮件，请核对发送状态。${note}\n收件人　${draft.to.join(', ')}\n主题　${draft.subject}\n\n${draft.text}`,
        [],
      );
    } catch {
      missing++;
    }
  }
  if (available) {
    for (const name of readdirSync(directory).sort()) {
      if (!name.endsWith('.json') || !z.uuid().safeParse(name.slice(0, -5)).success) continue;
      const id = name.slice(0, -5);
      indexed.delete(id);
      try {
        const path = join(directory, name);
        if (!present(path, 'file')) throw new Error('缺少原件');
        const draft = local.parse(JSON.parse(readFileSync(path, 'utf8')));
        if (draft.id !== id) throw new Error('草稿编号不一致');
        save(
          `收件人　${draft.recipientText}\n主题　${draft.subject}\n\n${draft.text || draft.html}\n`,
          draft.files,
        );
      } catch {
        missing++;
      }
    }
  }
  return { saved, missing: missing + indexed.size };
}

const args = process.argv.slice(2);
if (args.length !== 2 || args.some((arg) => !arg || arg.startsWith('-'))) {
  console.log(usage);
  if (args.length !== 1 || args[0] !== '--help') process.exitCode = 1;
} else {
  try {
    const { root, data, output } = recoveryFolders(args[0]!, args[1]!);
    const { db } = openBackup(join(data, 'dela.db'));
    try {
      const canvas = recoverCanvas(db, root, output);
      const mail = recoverDrafts(db, data, output);
      console.log(
        `Canvas 引用已恢复 ${canvas.saved} 条，待手动处理 ${canvas.missing} 条。邮件草稿已导出 ${mail.saved} 份，未完整导出 ${mail.missing} 份。`,
      );
      console.log('原备份已保留。导出文件为明文。请核对文件来源后再打开附件。');
      if (canvas.missing || mail.missing) process.exitCode = 1;
    } finally {
      db.close();
    }
  } catch (error) {
    console.error(
      error instanceof BackupError
        ? error.message
        : '恢复未完成。请核对导出的备份、磁盘空间和空目录权限。原备份已保留。',
    );
    process.exitCode = 1;
  }
}
