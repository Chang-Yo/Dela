import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function post(id: number, cooked = `<p>楼 ${id}</p>`) {
  return {
    id,
    postNumber: id,
    username: `u${id}`,
    createdAt: '2026-10-01T00:00:00.000Z',
    replyToPostNumber: null,
    cooked,
  };
}

// 测试沿用旧版样本格式，每次只生成临时密钥与虚构楼层。
export function fixture(data: string, wrap: (key: string) => Buffer) {
  const root = join(data, 'shuiyuan-snapshots');
  const dir = join(root, '42');
  const partial = join(root, '42.partial');
  mkdirSync(join(dir, 'images'), { recursive: true });
  mkdirSync(join(partial, 'images'), { recursive: true });
  const key = randomBytes(32);
  writeFileSync(join(root, 'key.bin'), wrap(key.toString('base64')), { flag: 'wx' });
  const seal = (text: string) => {
    const header = Buffer.from('DELA-SNAPSHOT-1'),
      nonce = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(header);
    const body = Buffer.concat([cipher.update(text), cipher.final()]);
    return Buffer.concat([header, nonce, cipher.getAuthTag(), body]);
  };

  const image = '0123456789abcdef0123456789abcdef.jpg';
  const index = { title: '长帖', savedAt: '2026-11-01', postCount: 1, pageSize: 10 };
  writeFileSync(join(dir, 'index.json'), seal(JSON.stringify(index)));
  const img = `<img src="dela-resource://shuiyuan-snapshot/42/${image}">`;
  writeFileSync(join(dir, 'page-0.json'), seal(JSON.stringify([post(1, '测试楼层' + img)])));
  writeFileSync(join(dir, 'images', image), seal('bytes'));
  const line = (item: ReturnType<typeof post>) =>
    seal(JSON.stringify(item)).toString('base64') + '\n';
  writeFileSync(join(partial, 'posts.ndjson'), line(post(2, '草稿楼层')));
  return { root, dir, partial, seal, line, img, index, image };
}
