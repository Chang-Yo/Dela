import { app, safeStorage } from 'electron';
import { createDecipheriv } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface SnapshotIndex {
  title: string;
  savedAt: string;
  postCount: number;
  pageSize: number;
}

export interface ShuiyuanSnapshotPost {
  postNumber: number;
  username: string;
  createdAt: string;
  replyToPostNumber: number | null;
  /** 图片已改写为本地快照地址；下载失败的图片保留原地址；草稿里还没下载的图片带 data-snapshot-pending。 */
  cooked: string;
}

export const snapshotDirectoryName = 'shuiyuan-snapshots';
export const snapshotRoot = () => join(app.getPath('userData'), snapshotDirectoryName);
export const snapshotDir = (topicId: number) => join(snapshotRoot(), String(topicId));
export const partialDir = (topicId: number) => join(snapshotRoot(), `${topicId}.partial`);

const ENCRYPTED_HEADER = Buffer.from('DELA-SNAPSHOT-1');
let cachedKey: { root: string; key: Buffer } | undefined;

function snapshotKey(): Buffer {
  const root = snapshotRoot();
  if (cachedKey?.root === root) return cachedKey.key;
  const sealed = readFileSync(join(root, 'key.bin'));
  const key = Buffer.from(safeStorage.decryptString(sealed), 'base64');
  if (key.length !== 32) throw new Error('无法读取本机水源快照密钥');
  cachedKey = { root, key };
  return key;
}

export function decryptSnapshotBytes(encrypted: Buffer): Buffer {
  const offset = ENCRYPTED_HEADER.length;
  if (encrypted.length < offset + 28 || !encrypted.subarray(0, offset).equals(ENCRYPTED_HEADER))
    throw new Error('水源快照无法解密，原文件已保留');
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      snapshotKey(),
      encrypted.subarray(offset, offset + 12),
    );
    decipher.setAAD(ENCRYPTED_HEADER);
    decipher.setAuthTag(encrypted.subarray(offset + 12, offset + 28));
    return Buffer.concat([decipher.update(encrypted.subarray(offset + 28)), decipher.final()]);
  } catch (cause) {
    throw new Error('水源快照无法解密，原文件已保留', { cause });
  }
}

export async function readSnapshotBytes(path: string): Promise<Buffer> {
  return decryptSnapshotBytes(await readFile(path));
}

async function readSnapshotIndex(dir: string): Promise<SnapshotIndex | null> {
  try {
    return JSON.parse((await readSnapshotBytes(join(dir, 'index.json'))).toString('utf8'));
  } catch {
    return null;
  }
}

export async function findShuiyuanSnapshot(topicId: number, draftOnly = false) {
  for (const draft of draftOnly ? [true] : [false, true]) {
    const dir = draft ? partialDir(topicId) : snapshotDir(topicId);
    const index = await readSnapshotIndex(dir);
    if (index) return { dir, index, draft };
  }
  return null;
}

export async function readShuiyuanSnapshot(
  topicId: number,
  snapshot?: Awaited<ReturnType<typeof findShuiyuanSnapshot>>,
) {
  const selected = snapshot === undefined ? await findShuiyuanSnapshot(topicId) : snapshot;
  if (!selected) return null;
  const { dir, index, draft } = selected;
  if (
    !Number.isSafeInteger(index.pageSize) ||
    index.pageSize < 1 ||
    !Number.isSafeInteger(index.postCount) ||
    index.postCount < 1
  )
    throw new Error('旧快照的楼层索引无效，原文件已保留');
  const posts: ShuiyuanSnapshotPost[] = [];
  for (let page = 0; page < Math.ceil(index.postCount / index.pageSize); page++)
    posts.push(
      ...JSON.parse((await readSnapshotBytes(join(dir, `page-${page}.json`))).toString('utf8')),
    );
  if (posts.length !== index.postCount) throw new Error('已读取的楼层和旧索引不一致，原文件已保留');
  return { title: index.title, savedAt: index.savedAt, posts, draft };
}
