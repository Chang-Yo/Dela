// 目录通过标准 tar.gz 流传输；只接收普通文件和目录，失败时清理本次创建的目标。
import { lstat, mkdir, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { posix } from 'node:path';
import { create, extract } from 'tar';

export async function packDirectory(directory: string) {
  if (!(await lstat(directory)).isDirectory()) throw new Error(`不是普通文件夹：${directory}`);
  const archive = create(
    {
      cwd: directory,
      gzip: true,
      strict: true,
      portable: true,
      filter(path, entry) {
        if (
          !('isFile' in entry) ||
          (!entry.isFile() && !entry.isDirectory()) ||
          path.split('/').some((part) => part !== part.trimEnd())
        ) {
          archive.emit('error', new Error(`文件夹包含不支持传输的条目：${path}`));
          return false;
        }
        // 硬链接按独立文件传输，接收端无需创建链接。
        entry.nlink = 1;
        return true;
      },
    },
    ['.'],
  );
  return archive;
}

export async function extractDirectory(source: Readable, directory: string): Promise<void> {
  await mkdir(directory);
  const paths = new Set<string>();
  const archive = extract({
    cwd: directory,
    strict: true,
    preserveOwner: false,
    filter(path, entry) {
      const parts = path.split('/');
      const normalized = posix.normalize(path).replace(/\/$/, '');
      const key = process.platform === 'linux' ? normalized : normalized.toLowerCase();
      if (
        !('type' in entry) ||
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
        archive.emit('error', new Error(`归档包含不支持的条目：${path}`));
        return false;
      }
      paths.add(key);
      entry.mode = entry.type === 'Directory' ? 0o755 : 0o644 | ((entry.mode ?? 0) & 0o111);
      return true;
    },
  });
  let failure: Error | undefined;
  archive.on('error', (error) => {
    failure ??= error;
  });
  const settled = new Promise<void>((resolve) => archive.on('finish', resolve));
  try {
    try {
      await pipeline(source, createGunzip(), archive);
    } finally {
      archive.end();
      await settled;
    }
    if (failure) throw failure;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
