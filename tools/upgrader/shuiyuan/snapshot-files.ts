import { createDecipheriv, createHash } from 'node:crypto';
import { createReadStream, lstatSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';

const indexSchema = z.object({
  title: z.string(),
  savedAt: z.string(),
  postCount: z.int().positive(),
  pageSize: z.int().positive(),
});
const postSchema = z.object({
  postNumber: z.int().positive(),
  username: z.string(),
  createdAt: z.string(),
  replyToPostNumber: z.int().positive().nullable().default(null),
  cooked: z.string(),
});
type SnapshotPost = z.infer<typeof postSchema>;

export function regularFile(path: string) {
  if (!lstatSync(path).isFile()) throw new Error('备份中只能读取普通文件');
  return path;
}

// 沿用旧版快照格式。每次独立读取备份中的密钥，避免在不同备份之间复用。
const ENCRYPTED_HEADER = Buffer.from('DELA-SNAPSHOT-1');
function decryptSnapshotBytes(key: Buffer, encrypted: Buffer): Buffer {
  const offset = ENCRYPTED_HEADER.length;
  if (encrypted.length < offset + 28 || !encrypted.subarray(0, offset).equals(ENCRYPTED_HEADER))
    throw new Error('水源快照无法解密，原文件已保留');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(offset, offset + 12));
    decipher.setAAD(ENCRYPTED_HEADER);
    decipher.setAuthTag(encrypted.subarray(offset + 12, offset + 28));
    return Buffer.concat([decipher.update(encrypted.subarray(offset + 28)), decipher.final()]);
  } catch (cause) {
    throw new Error('水源快照无法解密，原文件已保留', { cause });
  }
}

export async function readTopic(dir: string, topicId: number, draft: boolean, key: Buffer) {
  if (!lstatSync(dir).isDirectory()) throw new Error('快照目录无效');
  async function read(name: string) {
    return decryptSnapshotBytes(key, await readFile(regularFile(join(dir, name))));
  }
  const posts: SnapshotPost[] = [];
  let title = '水源话题 ' + topicId;
  let note = '旧快照尚未完成，仅包含本机已保存的楼层。';
  // 草稿可能只写了一半索引。只有它自身留有逐行缓存时才恢复该版本。
  const index = await read('index.json')
    .then((bytes) => indexSchema.parse(JSON.parse(bytes.toString('utf8'))))
    .catch((error: unknown) => {
      if (!draft || !lstatSync(join(dir, 'posts.ndjson'), { throwIfNoEntry: false })?.isFile())
        throw error;
      return null;
    });
  if (!index) {
    const input = createReadStream(regularFile(join(dir, 'posts.ndjson')), { encoding: 'utf8' });
    const lines = createInterface({ input, crlfDelay: Infinity });
    const cached = new Map<number, SnapshotPost>();
    try {
      for await (const line of lines) {
        if (!line) continue;
        const value = decryptSnapshotBytes(key, Buffer.from(line, 'base64'));
        const post = postSchema.parse(JSON.parse(value.toString('utf8')));
        cached.set(post.postNumber, post);
      }
    } finally {
      lines.close();
      input.destroy();
    }
    posts.push(...[...cached.values()].sort((a, b) => a.postNumber - b.postNumber));
  } else {
    title = index.title || title;
    note = '导出自' + (draft ? '未完成的' : '') + '本地快照 · ' + index.savedAt;
    const pageSchema = z.array(postSchema);
    for (let page = 0; page < Math.ceil(index.postCount / index.pageSize); page++) {
      const bytes = await read(`page-${page}.json`);
      posts.push(...pageSchema.parse(JSON.parse(bytes.toString('utf8'))));
    }
    if (
      posts.length !== index.postCount ||
      new Set(posts.map((post) => post.postNumber)).size !== posts.length
    )
      throw new Error('已读取的楼层和旧索引不一致，原文件已保留');
  }

  // 草稿里可能还没有本地图片地址，按旧版缓存名找到已下载的原图。
  const images = join(dir, 'images');
  const cached = new Map<string, string>();
  const stat = lstatSync(images, { throwIfNoEntry: false });
  if (stat) {
    if (!stat.isDirectory()) throw new Error('快照图片目录无效');
    for (const name of await readdir(images)) {
      if (/^[0-9a-f]{32}\.(?:jpe?g|png|gif|webp|avif|svg|bmp)$/.test(name))
        cached.set(name.slice(0, 32), name);
    }
  }
  async function getAsset(address: URL) {
    let name: string | undefined;
    if (address.protocol === 'dela-resource:' && address.host === 'shuiyuan-snapshot') {
      const image = address.pathname.match(/^\/(\d+)\/([0-9a-f]{32}\.[a-z]+)$/);
      if (!image || Number(image[1]) !== topicId || cached.get(image[2]!.slice(0, 32)) !== image[2])
        throw new Error('旧快照中的图片地址无效');
      name = image[2];
    } else if (address.protocol === 'https:' || address.protocol === 'http:') {
      name = cached.get(createHash('sha256').update(address.href).digest('hex').slice(0, 32));
    }
    if (!name) return null;
    return { bytes: await read(join('images', name)), ext: name.slice(33) };
  }
  return { title, posts, note, getAsset };
}
