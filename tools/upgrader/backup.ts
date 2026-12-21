import { lstatSync, realpathSync, readdirSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

// 仅允许输出固定提示。文件和数据库的原始异常可能含有私人路径和配置内容。
export class BackupError extends Error {}

export function present(path: string, kind: 'file' | 'directory') {
  const item = lstatSync(path, { throwIfNoEntry: false });
  if (!item) return false;
  if (kind === 'file' ? !item.isFile() : !item.isDirectory())
    throw new BackupError('备份含链接或类型不符的文件，请重新导出。');
  return true;
}

export function directory(path: string, message: string) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new BackupError(message);
  return realpathSync(path);
}

function inside(parent: string, child: string) {
  const rel = relative(parent, child);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

export function requireEmptyDirectory(output: string) {
  if (
    !lstatSync(output).isDirectory() ||
    realpathSync(output) !== output ||
    readdirSync(output).length
  ) {
    throw new BackupError('输出目录必须为空。已有文件已保留，请另建一个空目录。');
  }
}

export function recoveryFolders(backup: string, destination: string) {
  const root = directory(backup, '请选择旧版 Dela 导出的备份根目录。');
  const output = directory(destination, '请先创建独立的空目录作为输出目录。');
  if (inside(root, output) || inside(output, root))
    throw new BackupError('输出目录必须独立于备份目录。');
  requireEmptyDirectory(output);
  const data = directory(
    join(root, '应用数据'),
    '备份根目录下未找到「应用数据」。请勿选择正在使用的配置目录。',
  );
  return { root, data, output };
}
