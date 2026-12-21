import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { fixture, post } from './fixture';
import { exportShuiyuanSnapshots, inspectFolders } from './recover';

function setup() {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'Dela 备份 #1-'));
  onTestFinished(() => temp.remove());
  const backup = join(temp.path, 'backup');
  const data = join(backup, '应用数据');
  const output = join(temp.path, 'output');
  mkdirSync(output);
  const source = fixture(data, (key) => Buffer.from('sealed:' + key));
  const decrypt = vi.fn((sealed: Buffer) => {
    if (!sealed.toString().startsWith('sealed:')) throw new Error('private-fixture-value');
    return sealed.toString().slice(7);
  });
  async function recover(target = output) {
    return exportShuiyuanSnapshots(inspectFolders(backup, target), decrypt);
  }
  const fetch = vi.fn(() => {
    throw new Error('禁止联网');
  });
  vi.stubGlobal('fetch', fetch);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return { ...source, backup, data, output, recover, decrypt, fetch };
}

function text(path: string) {
  return readFileSync(path, 'utf8');
}

it('完整版本和未完成版本分别导出，沿用本地原图，保留备份与现有文件', async () => {
  const { dir, partial, seal, line, data, output, recover, decrypt, fetch } = setup();
  const db = join(data, 'dela.db');
  writeFileSync(db, '仅作文件占位');
  const original = 'https://shuiyuan.sjtu.edu.cn/secure-uploads/original/4X/a/b/c/abc.jpeg';
  const hash = createHash('sha256').update(original).digest('hex').slice(0, 32);
  writeFileSync(join(partial, 'images', hash + '.jpg'), seal('draft image'));
  const lightbox = `<a class="lightbox" href="${original}"><img src="/img/xx.jpeg"></a>`;
  const journal =
    line(post(3, '旧版本')) + line(post(2, '早期楼层')) + line(post(3, '已更新' + lightbox));
  writeFileSync(join(partial, 'posts.ndjson'), journal);
  const { files, failed } = await recover();
  expect(failed).toEqual([]);
  expect(files).toHaveLength(2);
  const body = text(files[0]!);
  expect(body).toContain('# 长帖');
  const image = body.match(/\((shuiyuan-42-[^)]*\.jpg)\)/);
  expect(text(join(output, image![1]!))).toBe('bytes');
  const draft = text(files[1]!);
  expect(draft).toContain('尚未完成');
  expect(draft).not.toContain('旧版本');
  expect(draft).toMatch(/早期楼层[\s\S]+已更新/);
  const asset = draft.match(/\((shuiyuan-42-[^)]*\.jpg)\)/);
  expect(text(join(output, asset![1]!))).toBe('draft image');
  expect(decrypt).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();
  expect(text(db)).toBe('仅作文件占位');
  expect(readdirSync(data).sort()).toEqual(['dela.db', 'shuiyuan-snapshots']);
  expect(readdirSync(dir).sort()).toEqual(['images', 'index.json', 'page-0.json']);
  expect(text(join(partial, 'posts.ndjson'))).toBe(journal);
  writeFileSync(files[0]!, '我的修改');
  await expect(recover()).rejects.toThrow('输出目录必须为空');
  expect(text(files[0]!)).toBe('我的修改');
  expect(decrypt).toHaveBeenCalledTimes(1);
});

it('原密钥不可用时停止，不泄露底层错误，并允许恢复后重试', async () => {
  const { root, output, recover } = setup();
  const path = join(root, 'key.bin');
  const original = readFileSync(path);
  for (const value of ['unreadable', 'sealed:short']) {
    writeFileSync(path, value);
    await expect(recover()).rejects.toThrow(
      '无法读取本机水源快照密钥。请使用原电脑、原系统账户及包含 key.bin 的同一份完整备份。',
    );
    expect(readdirSync(output)).toEqual([]);
    expect(text(path)).toBe(value);
  }
  writeFileSync(path, original);
  expect((await recover()).files).toHaveLength(2);
  expect(readFileSync(path)).toEqual(original);
});

it('仅有草稿时不用数据库即可恢复，缺少的图片保留在线链接', async () => {
  const { root, dir, partial, line, recover, fetch } = setup();
  renameSync(dir, join(root, 'unrelated'));
  writeFileSync(join(partial, 'posts.ndjson'), line(post(3, '<img src="/img/lost.jpg">')));
  const { files, failed } = await recover();
  expect(failed).toEqual([]);
  expect(files).toHaveLength(1);
  expect(files[0]).toMatch(/水源话题 42\.md$/);
  expect(text(files[0]!)).toContain('[在线图片](https://shuiyuan.sjtu.edu.cn/img/lost.jpg)');
  expect(fetch).not.toHaveBeenCalled();
});

it('带索引的草稿保留楼层和回复链接，不将标题用于拼接路径', async () => {
  const { partial, seal, index, output, recover } = setup();
  const value = { ...index, title: '../../测试', pageSize: 1, postCount: 2 };
  writeFileSync(join(partial, 'index.json'), seal(JSON.stringify(value)));
  writeFileSync(join(partial, 'page-0.json'), seal(JSON.stringify([post(1)])));
  writeFileSync(
    join(partial, 'page-1.json'),
    seal(JSON.stringify([{ ...post(2), replyToPostNumber: 1 }])),
  );
  const { files, failed } = await recover();
  expect(failed).toEqual([]);
  expect(files[1]).toBe(join(realpathSync(output), '水源话题 42（未完成）.md'));
  expect(text(files[1]!)).toContain('[回复第 1 楼](#第-1-楼)');
  expect(text(files[1]!)).toContain('未完成的本地快照');
});

it.each(['损坏', '错误页数', '索引缺失', '无效页长'])(
  '完整快照%s时不混用草稿楼层',
  async (problem) => {
    const { dir, seal, index, recover } = setup();
    const path = join(dir, 'index.json');
    if (problem === '损坏') writeFileSync(path, 'damaged');
    if (problem === '索引缺失') renameSync(path, join(dir, 'unrelated'));
    if (problem === '错误页数')
      writeFileSync(path, seal(JSON.stringify({ ...index, postCount: 2 })));
    if (problem === '无效页长')
      writeFileSync(path, seal(JSON.stringify({ ...index, pageSize: 0 })));
    const { files, failed } = await recover();
    expect(failed).toEqual(['42']);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/未完成/);
    expect(text(files[0]!)).toContain('草稿楼层');
  },
);

it('后续图片损坏时清理刚才写入的图片，不留下半份明文', async () => {
  const { dir, img, seal, partial, output, recover } = setup();
  const second = img.replace('/42/', '/43/');
  writeFileSync(join(dir, 'page-0.json'), seal(JSON.stringify([post(1, img + second)])));
  writeFileSync(join(partial, 'posts.ndjson'), 'damaged\n');
  const { files, failed } = await recover();
  expect(failed).toEqual(['42', '42.partial']);
  expect(files).toEqual([]);
  expect(readdirSync(output)).toEqual([]);
});

it('不向备份内部写入，不接收用户数据目录，不跟随链接', async () => {
  const { backup, data, output, dir, root, decrypt, recover } = setup();
  const inner = join(data, 'inner');
  mkdirSync(inner);
  await expect(recover(inner)).rejects.toThrow('独立于备份');
  expect(() => inspectFolders(data, output)).toThrow('备份根目录');
  const linked = join(backup, 'linked');
  symlinkSync(output, linked, 'junction');
  await expect(recover(linked)).rejects.toThrow('独立的空目录');
  expect(decrypt).not.toHaveBeenCalled();
  symlinkSync(dir, join(root, '45'), 'junction');
  expect((await recover()).failed).toEqual(['45']);
});

it('同一份备份可以分别恢复到两个空目录，互相独立', async () => {
  const { output, recover } = setup();
  const second = join(output, '..', 'another');
  mkdirSync(second);
  const a = await recover();
  const b = await recover(second);
  writeFileSync(a.files[0]!, '编辑第一份');
  expect(text(b.files[0]!)).toContain('测试楼层');
});

it('仅允许未完成版本从自身缓存恢复损坏的索引', async () => {
  const { partial, recover } = setup();
  writeFileSync(join(partial, 'index.json'), 'unfinished');
  const { files, failed } = await recover();
  expect(failed).toEqual([]);
  expect(text(files[1]!)).toContain('草稿楼层');
  expect(text(files[1]!)).toContain('尚未完成');
});

it('系统密钥存储启动期间新增的文件不会被覆盖', async () => {
  const { backup, output, decrypt } = setup();
  const source = inspectFolders(backup, output);
  const path = join(output, '水源话题 42.md');
  writeFileSync(path, '刚刚放入的内容');
  await expect(exportShuiyuanSnapshots(source, decrypt)).rejects.toThrow('输出目录必须为空');
  expect(text(path)).toBe('刚刚放入的内容');
  expect(decrypt).not.toHaveBeenCalled();
});
