import { afterEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { gzipSync } from 'node:zlib';
import { Header } from 'tar';
import { packDirectory, extractDirectory } from '@dela-agent/platform/remote/archive';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});
async function temporary() {
  const directory = await mkdtemp(join(tmpdir(), 'dela-archive-'));
  directories.push(directory);
  return directory;
}

it('流式往返中文名称、空目录和二进制文件，拒绝覆盖现有目录', async () => {
  const root = await temporary();
  const source = join(root, 'source');
  await mkdir(join(source, '子目录', '空目录'), { recursive: true });
  const content = Buffer.from([0, 255, 42, 10]);
  await writeFile(join(source, '子目录', '内容.bin'), content);
  const packed = await buffer(await packDirectory(source));
  const destination = join(root, 'copy');
  await extractDirectory(Readable.from(packed), destination);
  expect(await readFile(join(destination, '子目录', '内容.bin'))).toEqual(content);
  expect(await readdir(join(destination, '子目录', '空目录'))).toEqual([]);
  await expect(extractDirectory(Readable.from(packed), destination)).rejects.toThrow();
  expect(await readFile(join(destination, '子目录', '内容.bin'))).toEqual(content);
});

it.each(['../outside', '/outside', 'C:/outside', 'link'])(
  '拒绝危险归档条目 %s 并清理目录',
  async (path) => {
    const root = await temporary();
    const header = new Header({
      path,
      type: path === 'link' ? 'SymbolicLink' : 'File',
      linkpath: '../outside',
      size: 0,
    });
    header.encode();
    const packed = gzipSync(Buffer.concat([header.block!, Buffer.alloc(1024)]));
    const destination = join(root, 'copy');
    await expect(extractDirectory(Readable.from(packed), destination)).rejects.toThrow();
    expect(await readdir(root)).toEqual([]);
  },
);

it('拒绝 gzip 截断，并等写入结束后清理半成品', async () => {
  const root = await temporary();
  const source = join(root, 'source');
  await mkdir(source);
  await writeFile(join(source, 'large.bin'), Buffer.alloc(1024 * 1024, 42));
  const packed = await buffer(await packDirectory(source));
  const destination = join(root, 'copy');
  await expect(
    extractDirectory(Readable.from(packed.subarray(0, -8)), destination),
  ).rejects.toThrow();
  expect(await readdir(root)).toEqual(['source']);
});

it('上传不跟随文件夹中的符号链接', async () => {
  const root = await temporary();
  const source = join(root, 'source');
  await mkdir(source);
  await symlink(root, join(source, 'link'), 'junction');
  await expect(buffer(await packDirectory(source))).rejects.toThrow('不支持传输');
});
