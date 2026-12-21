// 工作区共用文件操作规则；执行端只负责本机文件系统或 helper 的读写。
import * as paths from 'node:path';
import { lstat, stat, mkdir, writeFile } from 'node:fs/promises';
import { lstatSync, realpathSync, renameSync } from 'node:fs';
import { helperSession } from '@dela-agent/platform/remote/helper';
import type { RemoteTarget } from '@dela-agent/platform/remote/transport';
import { notifyRemoteChange } from '@dela-agent/platform/remote/events';
import { hostPorts } from '@dela-agent/platform/ports';
import { diskName } from './disk-name';

export function workspaceFileSystem(remote?: { target: RemoteTarget; root: string }) {
  const path = remote ? paths.posix : paths;
  const session = remote && helperSession(remote.target);
  const caseOnlyRename = (from: string, to: string) =>
    !remote &&
    from.toLowerCase() === to.toLowerCase() &&
    realpathSync.native(from) === realpathSync.native(to);
  const inspect = async (names: string[]) => {
    if (session) return session.stat(names);
    return Promise.all(
      names.map(async (name) => {
        try {
          const info = await lstat(name);
          return { path: name, exists: true, directory: info.isDirectory() };
        } catch (error) {
          if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''))
            return { path: name, exists: false, directory: false };
          throw error;
        }
      }),
    );
  };
  const directory = async (name: string) => {
    if (!remote || !session) {
      if (!(await stat(name)).isDirectory()) throw new Error('请选择普通文件夹');
      return;
    }
    const root = remote.root.replace(/\/+$/, '') || '/';
    const suffix = path.relative(root, name);
    if (suffix === '..' || suffix.startsWith('../') || path.isAbsolute(suffix))
      throw new Error('只能访问远程项目目录之内的路径');
    const ancestors = [root];
    for (const part of suffix.split('/').filter(Boolean)) {
      if (part !== part.trimEnd()) throw new Error('远端目录名称末尾不能有空白');
      ancestors.push(path.join(ancestors.at(-1)!, part));
    }
    const [project, ...children] = await inspect(ancestors);
    if (!project?.exists || children.some((item) => !item.directory))
      throw new Error('请选择项目内存在的普通文件夹');
  };
  return {
    path,
    inspect,
    directory,
    caseOnlyRename,
    name: (value: string) => {
      if (!value || value === '.' || value === '..' || /[\\/]/.test(value) || value.includes('\0'))
        throw new Error('请输入单个文件或文件夹名称');
      if (value !== value.trimEnd()) throw new Error('名称末尾不能有空白');
      return remote ? value : diskName(value);
    },
    mkdir: async (name: string) => {
      if (session) await session.mkdir(name);
      else await mkdir(name);
    },
    write: async (name: string, text: string) => {
      if (session) await session.writeFile(name, text, true);
      else await writeFile(name, text, { flag: 'wx' });
    },
    move: async (from: string, to: string) => {
      if (remote && session) await session.move(remote.root, from, to);
      else {
        if (from !== to && lstatSync(to, { throwIfNoEntry: false }) && !caseOnlyRename(from, to))
          throw new Error(`「${path.basename(to)}」已存在`);
        renameSync(from, to);
      }
    },
    remove: async (name: string) => {
      if (remote && session) await session.remove(remote.root, name);
      else await hostPorts().desktop.trash(name);
    },
    changed: (name: string) => {
      if (remote) notifyRemoteChange(name);
    },
  };
}

type WorkspaceFileSystem = ReturnType<typeof workspaceFileSystem>;

export async function importFilePath(
  fs: WorkspaceFileSystem,
  parent: string,
  name: string,
  folder: boolean,
) {
  const safe = fs.name(name);
  const extension = folder ? '' : fs.path.extname(safe);
  const stem = extension ? safe.slice(0, -extension.length) : safe;
  let path = fs.path.join(parent, safe);
  for (let index = 2; (await fs.inspect([path]))[0]?.exists; index += 1)
    path = fs.path.join(parent, `${stem} (${index})${extension}`);
  return path;
}

export async function createFilePath(
  fs: WorkspaceFileSystem,
  parent: string,
  name: string,
  kind: 'file' | 'folder',
  text = '',
) {
  if (/^[\\/]|^[a-z]:/i.test(name)) throw new Error('请输入相对于当前目录的路径');
  const segments = name.split(/[\\/]+/).filter(Boolean);
  if (!segments.length) throw new Error('请输入名称');
  if (segments.some((part) => part === '.' || part === '..'))
    throw new Error('名称不能包含「.」或「..」路径段');
  const names = segments.map(fs.name);
  const folder = kind === 'folder' || /[\\/]$/.test(name);
  await fs.directory(parent);
  const targets: string[] = [];
  for (const name of names) targets.push(fs.path.join(targets.at(-1) ?? parent, name));
  const stats = await fs.inspect(targets);
  if (stats.at(-1)?.exists) throw new Error(`「${names.at(-1)}」已存在`);
  for (const [index, info] of stats.slice(0, -1).entries())
    if (info.exists && !info.directory) throw new Error(`「${names[index]}」已存在且不是文件夹`);
  for (const [index, path] of targets.slice(0, -1).entries()) {
    if (!stats[index]?.exists) {
      await fs.mkdir(path);
      fs.changed(fs.path.dirname(path));
    }
  }
  const path = targets.at(-1)!;
  if (folder) await fs.mkdir(path);
  else await fs.write(path, text);
  fs.changed(fs.path.dirname(path));
  return { path, kind: folder ? ('folder' as const) : ('file' as const) };
}

export async function validateFileMove(fs: WorkspaceFileSystem, from: string, to: string) {
  const suffix = fs.path.relative(from, to);
  if (
    suffix &&
    suffix !== '..' &&
    !suffix.startsWith(`..${fs.path.sep}`) &&
    !fs.path.isAbsolute(suffix)
  )
    throw new Error('不能移入自身或子文件夹');
  await fs.directory(fs.path.dirname(to));
  const [source, target] = await fs.inspect([from, to]);
  if (!source?.exists) throw new Error('文件不存在');
  if (from !== to && target?.exists && !fs.caseOnlyRename(from, to))
    throw new Error(`「${fs.path.basename(to)}」已存在`);
}
