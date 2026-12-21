import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readTopic, regularFile } from './snapshot-files';
import { writeTopicMarkdown } from './markdown';

import {
  BackupError as RecoveryError,
  directory,
  requireEmptyDirectory,
  recoveryFolders,
} from '../backup.ts';
export { RecoveryError };

export function inspectFolders(backup: string, destination: string) {
  const { data, output } = recoveryFolders(backup, destination);
  const snapshots = directory(join(data, 'shuiyuan-snapshots'), '备份中未找到水源快照目录。');
  const names = readdirSync(snapshots)
    .filter(
      (name) =>
        /^[1-9]\d*(?:\.partial)?$/.test(name) && Number.isSafeInteger(Number.parseInt(name, 10)),
    )
    .sort();
  if (!names.length) throw new RecoveryError('备份中没有完整快照或未完成的草稿。');
  return { data, output, snapshots, names };
}

export async function exportShuiyuanSnapshots(
  { output, snapshots, names }: ReturnType<typeof inspectFolders>,
  decryptString: (value: Buffer) => string,
) {
  requireEmptyDirectory(output);
  let key: Buffer;
  try {
    const sealed = readFileSync(regularFile(join(snapshots, 'key.bin')));
    key = Buffer.from(decryptString(sealed), 'base64');
    if (key.length !== 32) throw new Error();
  } catch {
    throw new RecoveryError(
      '无法读取本机水源快照密钥。请使用原电脑、原系统账户及包含 key.bin 的同一份完整备份。',
    );
  }
  const files: string[] = [];
  const failed: string[] = [];
  try {
    for (const name of names) {
      const topicId = Number.parseInt(name, 10);
      const draft = name.endsWith('.partial');
      try {
        const topic = await readTopic(join(snapshots, name), topicId, draft, key);
        const suffix = draft && names.includes(String(topicId)) ? '（未完成）' : '';
        const fileName = `水源话题 ${topicId}${suffix}.md`;
        files.push(await writeTopicMarkdown(topicId, output, fileName, topic));
      } catch {
        failed.push(name);
      }
    }
  } finally {
    key.fill(0);
  }
  return { files, failed };
}
