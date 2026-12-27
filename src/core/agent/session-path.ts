import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function normalizeWindowsShellPath(path: string): string {
  if (process.platform !== 'win32' || path.includes('\\')) return path;
  return path.replace(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/|$)/i, '$1:/');
}

/** 与 Pi 文件工具接受的路径写法对齐，远端项目再映射到 helper 实际访问的路径。 */
export function toolFilePath(input: string, cwd: string, mapPath?: (path: string) => string) {
  let path = normalizeWindowsShellPath(
    input.replace(/^@/, '').replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' '),
  );
  if (
    path === '~' ||
    path.startsWith('~/') ||
    (process.platform === 'win32' && path.startsWith('~\\'))
  )
    path = join(homedir(), path.slice(2));
  if (path.startsWith('file://')) path = fileURLToPath(path);
  const absolute = isAbsolute(path) ? resolve(path) : resolve(cwd, path);
  return mapPath ? mapPath(absolute) : absolute;
}

/** 会话内文件操作：相对路径按会话 cwd 解析，目标必须是本机真实存在的路径。
 *  不做目录边界限制——Agent 本身已能用 bash 读写任意位置，UI 只负责打开它产出的文件。 */
export function resolveSessionFile(cwd: string, rawPath: string): string {
  const target = resolve(cwd, rawPath);
  if (!existsSync(target)) throw new Error('文件不存在，可能已被移动或删除');
  return target;
}
