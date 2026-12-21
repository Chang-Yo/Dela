import { createReadStream, existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { hostPorts } from '@dela/platform/ports';
import { decryptSnapshotBytes, snapshotRoot, type ShuiyuanSnapshotPost } from './snapshot-files';
export const SHUIYUAN_SOURCE_PREFIX = 'shuiyuan-topic:';

export async function* readCachedPosts(partial: string): AsyncGenerator<ShuiyuanSnapshotPost> {
  const path = join(partial, 'posts.ndjson');
  if (!existsSync(path)) return;
  const input = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line) continue;
      yield JSON.parse(
        decryptSnapshotBytes(Buffer.from(line, 'base64')).toString('utf8'),
      ) as ShuiyuanSnapshotPost;
    }
  } finally {
    lines.close();
    input.destroy();
  }
}

export async function listSnapshotVersions() {
  const dirs = await readdir(snapshotRoot(), { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    },
  );
  const names = new Set(
    dirs.filter((d) => d.isDirectory() && /^\d+(?:\.partial)?$/.test(d.name)).map((d) => d.name),
  );
  return [...names].map((name) => {
    const topicId = Number.parseInt(name, 10),
      draft = name.endsWith('.partial') && names.has(String(topicId));
    const row = hostPorts()
      .database()
      .prepare('SELECT title FROM shuiyuan_topics WHERE topic_id=?')
      .get(topicId) as { title: string } | undefined;
    return {
      id: SHUIYUAN_SOURCE_PREFIX + topicId,
      name: (row?.title ?? '水源话题 ' + topicId) + (draft ? '（未完成）' : ''),
      draft,
    };
  });
}
