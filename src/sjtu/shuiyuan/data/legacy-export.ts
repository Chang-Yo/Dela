import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  availablePath,
  entry,
  localExportDirectory,
  upgradeProjectFiles,
} from '../../../modules/workspace';
import {
  findShuiyuanSnapshot,
  partialDir,
  snapshotDir,
  readSnapshotBytes,
  readShuiyuanSnapshot,
  type ShuiyuanSnapshotPost,
} from './snapshot-files';
import { listSnapshotVersions, readCachedPosts, SHUIYUAN_SOURCE_PREFIX } from './legacy-snapshots';
import { hostPorts } from '@dela/platform/ports';
import { writeTopicMarkdown } from '../main/export';

export async function exportLegacySnapshot(
  topicId: number,
  parentId: string | null,
  draftOnly = false,
) {
  const parent = localExportDirectory(parentId);
  const saved = await findShuiyuanSnapshot(topicId, draftOnly);
  if (!draftOnly && existsSync(snapshotDir(topicId)) && (!saved || saved.draft))
    throw new Error('旧快照的完整版本无法读取，原文件已保留');
  let topic: { title: string; posts: ShuiyuanSnapshotPost[] } | null = await readShuiyuanSnapshot(
    topicId,
    saved,
  );
  let recoveryNote = '';
  if (!topic) {
    const ref = hostPorts()
      .database()
      .prepare('SELECT title,url,excerpt FROM shuiyuan_topics WHERE topic_id=?')
      .get(topicId) as { title: string; url: string; excerpt: string | null } | undefined;
    const posts = new Map<number, ShuiyuanSnapshotPost>();
    for await (const post of readCachedPosts(partialDir(topicId))) posts.set(post.postNumber, post);
    if (posts.size) {
      topic = {
        title: ref?.title ?? '水源话题 ' + topicId,
        posts: [...posts.values()].sort((a, b) => a.postNumber - b.postNumber),
      };
      recoveryNote = '旧快照尚未完成，仅包含本机已保存的楼层。';
    } else if (
      ref?.excerpt &&
      !existsSync(snapshotDir(topicId)) &&
      !existsSync(partialDir(topicId))
    ) {
      const path = availablePath(parent, ref.title.slice(0, 150) + '（摘要）.md');
      await writeFile(
        path,
        ['# ' + ref.title, '旧引用只保留了首楼摘要。', ref.url, ref.excerpt].join('\n\n') + '\n',
        { flag: 'wx' },
      );
      return { ...entry(path), parentId };
    }
  }
  if (!topic) throw new Error('无法读取旧快照。请检查本机密钥，或从水源原帖另行导出。');
  const note = saved
    ? '导出自' + (saved.draft ? '未完成的' : '') + '本地快照 · ' + saved.index.savedAt
    : recoveryNote;
  // 旧草稿可能已经下载图片，但尚未来得及把楼层中的原网址改成本地地址。
  const images = join(saved?.dir ?? partialDir(topicId), 'images');
  const cached = new Map<string, string>();
  for (const name of await readdir(images).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  })) {
    if (/^[0-9a-f]{32}\.[a-z]+$/.test(name)) cached.set(name.slice(0, 32), name);
  }
  const path = await writeTopicMarkdown(
    topicId,
    parent,
    topic,
    async (address) => {
      let name: string | undefined;
      if (address.protocol === 'dela-resource:' && address.host === 'shuiyuan-snapshot') {
        const image = address.pathname.match(/^\/(\d+)\/([0-9a-f]{32}\.[a-z]+)$/);
        if (!image || Number(image[1]) !== topicId) throw new Error('旧快照中的图片地址无效');
        name = image[2];
      } else if (address.protocol === 'https:' || address.protocol === 'http:') {
        name = cached.get(createHash('sha256').update(address.href).digest('hex').slice(0, 32));
      }
      if (!name) return null;
      return { bytes: await readSnapshotBytes(join(images, name)), ext: name.slice(33) };
    },
    note,
  );
  return { ...entry(path), parentId };
}

export function migrateShuiyuanSnapshots() {
  return upgradeProjectFiles({
    prefix: SHUIYUAN_SOURCE_PREFIX,
    inventory: listSnapshotVersions,
    write: (id, parent, draft) =>
      exportLegacySnapshot(Number(id.slice(SHUIYUAN_SOURCE_PREFIX.length)), parent, draft),
  });
}
