import { createReadStream } from 'node:fs';
import { lstat, mkdir, readdir, rename, rm, utimes } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { hostPorts } from '../../../core/ports';
import {
  createWorkspaceEntry,
  projectLocation,
  workspaceProjects,
  workspaceRootDirectory,
} from '../../../modules/workspace';
import { readSetting, writeSetting } from '../../../modules/settings';
import type { PanResult } from '../contract';
import type { Pan, PanFile } from './api';

const cloudRoot = 'Dela/projects';
const markerSchema = z.object({
  format: z.literal('dela-project'),
  version: z.literal(2),
  uploadedAt: z.iso.datetime(),
});
const nameKey = (name: string) => name.normalize('NFC').toLowerCase();
const versionKey = (space: string, name: string) =>
  `pan-project-version:${JSON.stringify([space, nameKey(name)])}`;

const ignoredDirectories = new Set([
  '.git',
  '.svn',
  '.hg',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  '.vite',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  '.ssh',
]);

export function excluded(path: string): boolean {
  return path.split('/').some((name) => {
    const lower = name.toLowerCase();
    return (
      ignoredDirectories.has(lower) ||
      lower.startsWith('.env') ||
      lower.startsWith('.dela-cloud-') ||
      /\.(?:pem|key|p12|pfx)$/.test(lower) ||
      /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$/.test(lower) ||
      ['.ds_store', 'thumbs.db', '.npmrc', '.pypirc', '.netrc'].includes(lower)
    );
  });
}

export function validPath(path: string): boolean {
  return (
    path.length > 0 &&
    path
      .split('/')
      .every(
        (part) =>
          part.length > 0 &&
          part !== '.' &&
          part !== '..' &&
          !/[\\<>:"|?*]/.test(part) &&
          [...part].every((character) => character.charCodeAt(0) >= 32) &&
          !/[. ]$/.test(part) &&
          !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
      )
  );
}

async function fileHash(path: string, signal: AbortSignal): Promise<string | null> {
  try {
    const stats = await lstat(path);
    if (!stats.isFile() || stats.isSymbolicLink()) throw new Error('文件路径已变为目录或符号链接');
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
    return hash.digest('hex');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function safeLocalPath(root: string, path: string, createParents = false) {
  if (!validPath(path)) throw new Error('文件名无法安全保存到本机');
  const target = resolve(root, ...path.split('/'));
  const rel = relative(resolve(root), target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('文件路径超出项目目录');
  let current = root;
  const parts = path.split('/');
  for (let index = 0; index <= parts.length; index++) {
    if (index > 0) current = join(current, parts[index - 1]!);
    let stats;
    try {
      stats = await lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (index === 0) throw new Error('本地项目目录不存在');
      if (createParents && index < parts.length) await mkdir(current);
      continue;
    }
    if (stats.isSymbolicLink() || (index < parts.length && !stats.isDirectory()))
      throw new Error('路径包含符号链接或非目录，已跳过');
  }
  return target;
}

async function scanLocal(root: string, signal: AbortSignal, result: PanResult) {
  for (const privateDirectory of [
    hostPorts().paths.userData(),
    join(hostPorts().paths.home(), '.dela'),
  ]) {
    for (const [parent, child] of [
      [root, privateDirectory],
      [privateDirectory, root],
    ]) {
      const suffix = relative(resolve(parent!), resolve(child!));
      if (
        !suffix ||
        (!isAbsolute(suffix) &&
          suffix !== '..' &&
          !suffix.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`))
      )
        throw new Error('项目目录包含 Dela 应用数据或配置，请选择独立的项目文件夹');
    }
  }
  const files = new Map<string, { hash: string; modifiedAt: number }>();
  const walk = async (path: string) => {
    signal.throwIfAborted();
    for (const item of await readdir(join(root, path), { withFileTypes: true })) {
      const key = path ? `${path}/${item.name}` : item.name;
      if (excluded(key) || item.isSymbolicLink()) {
        result.skipped++;
        continue;
      }
      if (!validPath(key)) {
        result.issues.push(`${key}：文件名不适合跨设备同步`);
        result.skipped++;
        continue;
      }
      if (item.isDirectory()) await walk(key);
      else if (item.isFile()) {
        const target = await safeLocalPath(root, key);
        const stats = await lstat(target);
        const hash = await fileHash(target, signal);
        if (hash) files.set(key, { hash, modifiedAt: Math.floor(stats.mtimeMs) });
      }
    }
  };
  const stats = await lstat(root);
  if (stats.isSymbolicLink() || !stats.isDirectory())
    throw new Error('请选择本地项目目录，符号链接目录不参与同步');
  await walk('');
  return files;
}

async function scanRemote(client: Pan, root: string, result: PanResult) {
  const files = new Map<string, PanFile>();
  const names = new Set<string>();
  const walk = async (path: string) => {
    for (const item of await client.list(path ? `${root}/${path}` : root)) {
      if (!item.name || item.name.includes('/') || !validPath(item.name))
        throw new Error('云盘项目包含不支持的文件名');
      const key = path ? `${path}/${item.name}` : item.name;
      if (excluded(key)) {
        result.skipped++;
        continue;
      }
      const folded = key.normalize('NFC').toLowerCase();
      if (names.has(folded))
        throw new Error('云盘项目包含大小写或 Unicode 重名文件，请先在云盘整理');
      names.add(folded);
      if (item.type === 'dir') await walk(key);
      else files.set(key, item);
    }
  };
  await walk('');
  return files;
}

export async function syncProjectFiles(
  client: Pan,
  root: string,
  cloudDirectory: string,
  direction: 'upload' | 'pull',
  signal: AbortSignal,
  result: PanResult,
  progress: (message: string) => void,
) {
  const remoteRoot = `${cloudRoot}/${cloudDirectory}/files`;
  progress(`扫描 ${basename(root)}`);
  const local = await scanLocal(root, signal, result);
  const remote = await scanRemote(client, remoteRoot, result);
  const createdDirs = new Set<string>();
  for (const path of direction === 'upload' ? local.keys() : remote.keys()) {
    signal.throwIfAborted();
    progress(`${direction === 'upload' ? '上传' : '拉取'} ${basename(root)} / ${path}`);
    try {
      const remotePath = `${remoteRoot}/${path}`;
      const localFile = local.get(path);
      const remoteFile = remote.get(path);
      const remoteTime = remoteFile
        ? Date.parse(
            remoteFile.localModificationTime ??
              remoteFile.modificationTime ??
              remoteFile.creationTime ??
              '',
          )
        : null;
      if (remoteFile && !Number.isFinite(remoteTime))
        throw new Error('云端文件缺少有效修改时间，请重新上传该文件');
      if (
        localFile &&
        remoteTime !== null &&
        (direction === 'upload'
          ? localFile.modifiedAt < remoteTime
          : localFile.modifiedAt > remoteTime)
      ) {
        result.skipped++;
        continue;
      }
      if (direction === 'upload') {
        let directory = remoteRoot;
        for (const part of path.split('/').slice(0, -1)) {
          directory += `/${part}`;
          if (!createdDirs.has(directory)) {
            await client.mkdir(directory);
            createdDirs.add(directory);
          }
        }
        const source = await safeLocalPath(root, path);
        await client.upload(remotePath, source, localFile!.hash, true);
        result.uploaded++;
      } else {
        const target = await safeLocalPath(root, path, true);
        const staged = join(dirname(target), `.dela-cloud-${randomUUID()}.tmp`);
        try {
          const hash = await client.download(remotePath, staged);
          await safeLocalPath(root, path);
          const current = await fileHash(target, signal);
          if (current !== (localFile?.hash ?? null))
            throw new Error('本地文件在拉取期间发生变化，请保存后重新拉取');
          signal.throwIfAborted();
          const modifiedAt = new Date(remoteTime!);
          if (hash === current) {
            if (localFile!.modifiedAt !== remoteTime) await utimes(target, new Date(), modifiedAt);
            continue;
          }
          await utimes(staged, new Date(), modifiedAt);
          await rename(staged, target);
          result.downloaded++;
        } finally {
          await rm(staged, { force: true });
        }
      }
    } catch (error) {
      if (signal.aborted || (error instanceof Error && [401, 403].includes(Number(error.cause))))
        throw error;
      result.issues.push(
        `${basename(root)}/${path}：${error instanceof Error ? error.message : '同步失败'}`,
      );
    }
  }
}

export async function synchronize(
  client: Pan,
  direction: 'upload' | 'pull',
  projectId: string | undefined,
  signal: AbortSignal,
  result: PanResult,
  progress: (message: string) => void,
  automatic = false,
) {
  const localProjects = workspaceProjects.local();
  const requested = projectId ? localProjects.find((item) => item.id === projectId) : undefined;
  if (projectId && !requested) throw new Error('只支持本地项目同步');
  if (direction === 'upload') {
    if (!requested) throw new Error('请选择要上传的项目');
    const name = requested.name;
    if (name.includes('/') || !validPath(name)) throw new Error('项目名称不适合跨设备同步');
    const root = `${cloudRoot}/${name}`;
    const markerPath = `${root}/project.json`;
    const existing = await client.info(markerPath);
    const marker = existing ? markerSchema.parse(await client.readJson(markerPath)) : null;
    const key = versionKey(client.spaceKey, name);
    if (marker && readSetting(key) !== marker.uploadedAt)
      throw new Error('云端项目有尚未拉取的上传记录，请先拉取到本地，再上传');
    await client.mkdir('Dela');
    await client.mkdir(cloudRoot);
    await client.mkdir(root);
    await client.mkdir(`${root}/files`);
    await syncProjectFiles(client, requested.path, name, direction, signal, result, progress);
    if (!result.issues.length) {
      const uploadedAt = new Date(
        Math.max(Date.now(), marker ? Date.parse(marker.uploadedAt) + 1 : 0),
      ).toISOString();
      const bytes = Buffer.from(JSON.stringify({ format: 'dela-project', version: 2, uploadedAt }));
      await client.upload(
        markerPath,
        bytes,
        createHash('sha256').update(bytes).digest('hex'),
        Boolean(existing),
      );
      writeSetting(key, uploadedAt);
    }
    return;
  }
  if (!(await client.info(cloudRoot))) {
    if (requested) throw new Error('云盘中没有已登记项目，请先上传');
    return;
  }
  const catalog: { name: string; uploadedAt: string }[] = [];
  const names = new Set<string>();
  for (const item of await client.list(cloudRoot)) {
    signal.throwIfAborted();
    if (item.type !== 'dir' || item.name.includes('/') || !validPath(item.name)) continue;
    if (requested && nameKey(item.name) !== nameKey(requested.name)) continue;
    try {
      const path = `${cloudRoot}/${item.name}/project.json`;
      if (!(await client.info(path))) continue;
      const marker = markerSchema.parse(await client.readJson(path));
      const key = nameKey(item.name);
      if (names.has(key)) throw new Error('云盘包含大小写或 Unicode 重名项目，请先整理');
      names.add(key);
      catalog.push({ name: item.name, uploadedAt: marker.uploadedAt });
    } catch (error) {
      if (signal.aborted) throw error;
      result.issues.push(
        `${item.name}：${error instanceof Error ? error.message : '登记读取失败'}`,
      );
    }
  }
  const projects = catalog;
  if (requested && !projects.length) throw new Error('云盘中没有同名的已登记项目，请先上传');
  for (const item of projects) {
    signal.throwIfAborted();
    try {
      progress(`拉取项目 ${item.name}`);
      const matches = workspaceProjects
        .local()
        .filter((local) => nameKey(local.name) === nameKey(item.name));
      if (!requested && matches.length > 1)
        throw new Error('本机有多个同名项目，请从具体项目的菜单拉取');
      let project = requested ?? matches[0];
      // 启动自动拉取时，本地项目已存在且云端版本未变则直接跳过，避免每次启动全量哈希和重下。
      if (
        automatic &&
        project &&
        readSetting(versionKey(client.spaceKey, item.name)) === item.uploadedAt
      )
        continue;
      if (!project) {
        const target = await safeLocalPath(workspaceRootDirectory(), item.name);
        const existing = await lstat(target).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (existing) throw new Error('本机已有同名文件或文件夹，请先将该文件夹登记为项目');
        const created = await createWorkspaceEntry({
          parentId: null,
          name: item.name,
          kind: 'project',
        });
        const location = projectLocation(created.id);
        if (location.kind !== 'local') throw new Error('只支持拉取到本地项目');
        project = { id: created.id, name: created.name, path: location.path };
        result.imported++;
      }
      const issuesBefore = result.issues.length;
      await syncProjectFiles(client, project.path, item.name, direction, signal, result, progress);
      if (result.issues.length === issuesBefore)
        writeSetting(versionKey(client.spaceKey, item.name), item.uploadedAt);
    } catch (error) {
      if (signal.aborted) throw error;
      result.issues.push(
        `云盘项目 ${item.name}：${error instanceof Error ? error.message : '拉取失败'}`,
      );
    }
  }
}
