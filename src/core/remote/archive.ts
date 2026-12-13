// 目录通过标准 tar.gz 流传输；只接收普通文件和目录，失败时清理本次创建的目标。
import { lstat, mkdir, rm } from 'node:fs/promises';
import { finished, pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { posix } from 'node:path';
import { create, extract, type ReadEntry } from 'tar';

export async function packDirectory(directory: string) {
  if (!(await lstat(directory)).isDirectory()) throw new Error(`不是普通文件夹：${directory}`);
  return create(
    {
      cwd: directory,
      gzip: true,
      strict: true,
      portable: true,
      // Windows 默认给 filter 一份副本，修改 nlink 需要原始的 stat。
      bigint: false,
      filter(path, entry) {
        if (
          !('isFile' in entry) ||
          (!entry.isFile() && !entry.isDirectory()) ||
          path.split('/').some((part) => part !== part.trimEnd())
        ) {
          throw new Error(`文件夹包含不支持传输的条目：${path}`);
        }
        // 硬链接按独立文件传输，接收端无需创建链接。
        entry.nlink = 1;
        return true;
      },
    },
    ['.'],
  );
}

export async function extractDirectory(source: Readable, directory: string): Promise<void> {
  await mkdir(directory);
  const paths = new Set<string>();
  function onEntry(entry: ReadEntry) {
    const { path } = entry;
    const parts = path.split('/');
    const normalized = posix.normalize(path).replace(/\/$/, '');
    const key = process.platform === 'linux' ? normalized : normalized.toLowerCase();
    if (
      (entry.type !== 'File' && entry.type !== 'Directory') ||
      path.startsWith('/') ||
      /^[a-z]:/i.test(path) ||
      path.includes('\\') ||
      parts.some((part) => part === '..') ||
      paths.has(key) ||
      (process.platform === 'win32' &&
        parts.some(
          (part) =>
            part !== '.' &&
            part !== '' &&
            (/[<>:"|?*]/.test(part) ||
              [...part].some((character) => character.charCodeAt(0) < 32) ||
              /[. ]$/.test(part) ||
              /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part)),
        ))
    ) {
      throw new Error(`归档包含不支持的条目：${path}`);
    }
    paths.add(key);
    entry.mode = entry.type === 'Directory' ? 0o755 : 0o644 | ((entry.mode ?? 0) & 0o111);
  }

  const gunzip = createGunzip();
  try {
    await pipeline(source, gunzip, async () => {
      await extract({
        input: gunzip.iterator({ destroyOnReturn: false }),
        cwd: directory,
        strict: true,
        preserveOwner: false,
        onEntry,
      });
      // tar 读到归档末尾就会返回，仍需读完 gzip 才能校验尾部。
      await finished(gunzip.resume());
    });
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
