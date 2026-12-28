import { prepareStorage, entry, projectLocation, remoteProjectOf, workspaceFilePath } from './api';
import {
  downloadRemoteFile,
  remoteById,
  remoteJoin,
  targetOf,
  withinRemoteRoot,
} from '../../remotes';
import { parseRemoteNodeId } from '../../remotes/contract';
import { listRemoteDirectory } from '../../../core/remote/operations';
import { watchRemoteProject } from '../../../core/remote/watch';
import type { RemoteTarget } from '../../../core/remote/transport';
import { helperSession } from '../../../core/remote/helper';
import { getLocalWorkspaceState, searchLocalWorkspace } from './local-tree';
import { workspaceContract, type WorkspaceState } from '../contract';
import { dialog, shell } from 'electron';
import { emit, hostPorts } from '../../../core/ports';
import { watch, type FSWatcher } from 'node:fs';
import { basename, dirname, isAbsolute, join, posix, relative } from 'node:path';

const watchers = new Map<string, FSWatcher>();
let changedTimer: ReturnType<typeof setTimeout> | undefined;
const changedPaths = new Set<string>();
const remoteSearchLimit = 200;

function watchWorkspace(state: WorkspaceState) {
  const roots = new Set([
    join(state.directory, 'workspace'),
    ...state.entries
      .filter((item) => item.parentId === null && item.path && !item.remoteId)
      .map((item) =>
        item.kind === 'folder' || item.kind === 'project' ? item.path! : dirname(item.path!),
      ),
  ]);
  for (const root of roots) {
    if (
      [...roots].some((parent) => {
        if (parent === root) return false;
        const suffix = relative(parent, root);
        return (
          !isAbsolute(suffix) &&
          suffix !== '..' &&
          !suffix.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)
        );
      })
    )
      roots.delete(root);
  }
  for (const [root, watcher] of watchers) {
    if (roots.has(root)) continue;
    watcher.close();
    watchers.delete(root);
  }
  for (const root of roots) {
    if (watchers.has(root)) continue;
    try {
      const watcher = watch(root, { recursive: true, persistent: false }, (event, file) => {
        // 目录清单不含内容或 mtime；内容写入不应使整棵树和引用候选失效。
        const ignoreRules =
          file &&
          (basename(String(file)) === '.gitignore' ||
            /\.git[\\/]info[\\/]exclude$/.test(String(file)));
        if (event === 'change' && !ignoreRules) return;
        if (
          file &&
          !ignoreRules &&
          String(file)
            .split(/[\\/]/)
            .some((part) => part === '.git' || part === 'node_modules')
        )
          return;
        changedPaths.add(file ? join(root, String(file)) : root);
        clearTimeout(changedTimer);
        changedTimer = setTimeout(() => {
          const paths = [...changedPaths];
          changedPaths.clear();
          emit(workspaceContract, 'changed', paths);
        }, 200);
      });
      watcher.on('error', () => {
        watcher.close();
        watchers.delete(root);
      });
      watchers.set(root, watcher);
    } catch {
      /* 聚焦时重读仍可发现变化。 */
    }
  }
}

export async function workspaceState(): Promise<WorkspaceState> {
  const state = await getLocalWorkspaceState();
  watchWorkspace(state);
  return state;
}

const searches = new Map<string, AbortController>();

export async function searchLocal(rootId: string | null, query: string) {
  const key = rootId ?? '';
  searches.get(key)?.abort();
  if (!query.trim()) {
    searches.delete(key);
    return [];
  }
  const controller = new AbortController();
  searches.set(key, controller);
  try {
    return await searchLocalWorkspace(rootId, query, controller.signal);
  } finally {
    if (searches.get(key) === controller) searches.delete(key);
  }
}

function remoteAddress({ host, port }: RemoteTarget, path: string) {
  return `${host}${port ? ':' + port : ''}:${path}`;
}

export async function pickImportFiles(
  kind: 'file' | 'folder',
  parentId: string | null,
): Promise<string[]> {
  const remote = parentId && remoteProjectOf(parentId);
  const destination =
    parentId &&
    remote &&
    remoteAddress(remoteById(remote.remoteId), parseRemoteNodeId(parentId)?.path ?? remote.path);
  const item = kind === 'file' ? '文件' : '文件夹';
  const picked = await dialog.showOpenDialog({
    properties: [kind === 'file' ? 'openFile' : 'openDirectory', 'multiSelections'],
    title: destination ? `上传${item}至 ${destination}` : `导入本地${item}副本`,
    buttonLabel: destination ? '上传' : '导入副本',
  });
  return picked.canceled ? [] : picked.filePaths;
}

export async function pickProjectFolder(): Promise<string | null> {
  const picked = await dialog.showOpenDialog({
    title: '选择要作为项目打开的文件夹',
    properties: ['openDirectory'],
  });
  const path = picked.filePaths[0];
  return picked.canceled || !path ? null : path;
}

// 远端通道共用入口：路径一律先判「在项目根之内」，集中一处校验，漏判即越界读写。
export function remoteTargetOf(projectId: string) {
  const location = projectLocation(projectId);
  if (location.kind !== 'remote') throw new Error('该项目不是远程项目');
  return {
    target: targetOf(remoteById(location.remoteId)),
    root: location.path.replace(/\/+$/, '') || '/',
    remoteId: location.remoteId,
  };
}

export function remotePathIn(root: string, value: string) {
  const path = posix.normalize(value).replace(/\/+$/, '') || '/';
  if (!withinRemoteRoot(root, path)) throw new Error('只能访问远程项目目录之内的路径');
  return path;
}

export async function listRemote(projectId: string, path: string) {
  const { target, root } = remoteTargetOf(projectId);
  const wanted = remotePathIn(root, path);
  const entries = await listRemoteDirectory(target, wanted);
  return entries
    .map((entry) => ({ ...entry, path: remoteJoin(wanted, entry.name) }))
    .sort((left, right) =>
      left.directory === right.directory
        ? left.name.localeCompare(right.name)
        : Number(right.directory) - Number(left.directory),
    );
}

export async function downloadRemote(projectId: string, path: string) {
  const { target, root } = remoteTargetOf(projectId);
  const wanted = remotePathIn(root, path);
  const title = `从 ${remoteAddress(target, wanted)} 下载到本地`;
  const [info] = await helperSession(target).stat([wanted]);
  if (!info?.exists) throw new Error('远端路径不存在');
  if (info.directory) {
    const result = await dialog.showOpenDialog({
      title,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const destination = join(result.filePaths[0], basename(wanted) || 'remote');
    await helperSession(target).downloadDirectory(wanted, destination);
    shell.showItemInFolder(destination);
    return destination;
  }
  const result = await dialog.showSaveDialog({
    title,
    defaultPath: basename(wanted),
  });
  if (result.canceled || !result.filePath) return null;
  await downloadRemoteFile(target, wanted, result.filePath);
  shell.showItemInFolder(result.filePath);
  return result.filePath;
}

/** 越界的路径直接丢掉而不报错：集合来自界面的展开状态，报错会让整棵树失联。 */
export function watchRemote(projectId: string, paths: string[]) {
  const { target, root } = remoteTargetOf(projectId);
  const wanted = paths
    .map((path) => path.replace(/\/+$/, '') || '/')
    .filter((path) => withinRemoteRoot(root, path));
  return watchRemoteProject({
    projectId,
    target,
    root,
    paths: wanted.length && !wanted.includes(root) ? [root, ...wanted] : wanted,
  });
}

export async function remoteReferences(projectId: string, query: string, expanded = false) {
  const { target, root } = remoteTargetOf(projectId);
  // 全部来源沿用工作区搜索的请求量，单看文件时取到 helper 的上限。
  const { files, truncated } = await helperSession(target).findFiles(
    root,
    query,
    expanded ? 5000 : remoteSearchLimit,
  );
  return { files: files.map((file) => ({ key: remoteJoin(root, file), title: file })), truncated };
}

export async function searchRemote(projectId: string, query: string) {
  const { target, root } = remoteTargetOf(projectId);
  const term = query.trim();
  if (!term) return { files: [], truncated: false };
  const { files, truncated } = await helperSession(target).findFiles(root, term, remoteSearchLimit);
  return { files, truncated };
}

export async function openLocal(id: string) {
  prepareStorage();
  const item = entry(id);
  if (item.kind === 'project' && remoteProjectOf(id))
    throw new Error('远程项目不在本机，无法在本机打开目录');
  const path =
    item.kind === 'project' || item.kind === 'folder' ? item.path : await workspaceFilePath(id);
  if (!path) throw new Error('此内容没有本地文件');
  if (item.kind === 'project' || item.kind === 'folder') {
    const error = await shell.openPath(path);
    if (error) throw new Error(error);
    return;
  }
  shell.showItemInFolder(path);
}

export async function openFile(id: string) {
  prepareStorage();
  const path = await workspaceFilePath(id);
  if (!path) throw new Error('此内容没有本地文件');
  const error = await shell.openPath(path);
  if (error) throw new Error(error);
}

export async function chooseDirectory() {
  const result = await dialog.showOpenDialog({
    title: '新建工作区与课程资料的保存位置（已有文件不迁移）',
    defaultPath: hostPorts().paths.storage(),
    properties: ['openDirectory', 'createDirectory'],
  });
  const path = result.filePaths[0];
  if (!result.canceled && path) hostPorts().paths.setStorage(path);
  return hostPorts().paths.storage();
}
