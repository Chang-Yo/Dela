import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  statSync,
} from 'node:fs';
import { copyFile, cp, lstat, mkdir, readdir, realpath, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { hostPorts, type Projects } from '@dela-agent/platform/ports';
import { remoteById, targetOf } from '../../remotes';
import { locateRemote } from '@dela-agent/platform/remote/operations';
import { detachProjectSessions, projectSessionIds } from '@dela-agent/harness/sessions';
import { availablePath } from './disk-name';
import { officeZipMime } from '../../document';
import {
  workspaceEntryIdSchema,
  type WorkspaceEntryUpdate,
  decodeAssetPath,
  isRelativeAssetPath,
  matchMarkdownImageRefs,
  type WorkspaceCreateInput,
  type WorkspaceEntry,
  type WorkspaceState,
} from '../contract';
import { parseRemoteNodeId, remoteNodeId, withinRemotePath } from '../../remotes/contract';
import { helperSession } from '@dela-agent/platform/remote/helper';
import { shellQuote } from '@dela-agent/platform/remote/transport';
import {
  workspaceFileSystem,
  createFilePath,
  validateFileMove,
  importFilePath,
} from './file-system';
import {
  formatByName,
  imageMimeOf,
  pastedImageExtension,
  textDisplayOptions,
} from '@dela-agent/platform/protocol/files';
import {
  checkTextSaveSize,
  localFileFormat,
  readLocalText,
  textRevision,
  writeLocalText,
} from '@dela-agent/platform/data/text';
import type { DocumentContent } from '@dela-agent/platform/protocol/workbench';

export const idSchema = z.string().uuid();
const nameSchema = z.string().trim().min(1).max(200);
const entryColumns =
  'id, parent_id AS parentId, name, kind, remote_id AS remoteId, updated_at AS updatedAt';

const IMAGE_READ_MAX_BYTES = 50 * 1024 * 1024;

function entryLocalPath(item: WorkspaceEntry): string {
  if (item.path) return item.path;
  const stored = hostPorts()
    .database()
    .prepare('SELECT local_path AS path FROM workspace_entries WHERE id=?')
    .get(item.id) as { path: string | null };
  if (!stored.path) throw new Error('文件不存在');
  return stored.path;
}

type RemoteRoot = { id: string; path: string; remoteId: string };

function remoteRoots(): RemoteRoot[] {
  return hostPorts()
    .database()
    .prepare(
      `SELECT id, local_path AS path, remote_id AS remoteId FROM workspace_entries
       WHERE remote_id IS NOT NULL AND kind='project' AND local_path IS NOT NULL`,
    )
    .all() as RemoteRoot[];
}

const underRemoteRoot = (root: string, path: string) => {
  const base = root.replace(/\/+$/, '');
  return path === base || path.startsWith(`${base}/`);
};

// 文件操作只按项目身份区分本地与远端；裸路径推断只供明确的远端专用入口使用。
export function remoteProjectOf(id: string, inferFromPath = false): RemoteRoot | null {
  const roots = remoteRoots();
  const byId = roots.find((root) => root.id === id);
  if (byId) return byId;
  const node = parseRemoteNodeId(id);
  if (node) {
    const owner = roots.find((root) => root.id === node.projectId);
    return owner && underRemoteRoot(owner.path, node.path) ? owner : null;
  }
  if (!inferFromPath) return null;
  // 仅兼容明确要求远端路径的旧入口；文件操作始终依赖项目身份。
  const normalized = id.replace(/\\/g, '/');
  const matches = roots.filter((root) => underRemoteRoot(root.path, normalized));
  if (matches.length > 1) throw new Error('远端路径同时属于多个项目，无法确定归属');
  return matches[0] ?? null;
}

export function localProjectOf(path: string, projects = hostPorts().projects.local()) {
  return projects
    .filter((item) => {
      const suffix = relative(item.path, path);
      return !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith(`..${sep}`);
    })
    .sort((a, b) => b.path.length - a.path.length)[0];
}

export const workspaceProjects: Projects = {
  find: (id) =>
    (hostPorts()
      .database()
      .prepare(
        "SELECT name, local_path AS path FROM workspace_entries WHERE id=? AND kind='project'",
      )
      .get(id) as { name: string; path: string | null } | undefined) ?? null,
  local: () =>
    hostPorts()
      .database()
      .prepare(
        "SELECT id, name, local_path AS path FROM workspace_entries WHERE kind='project' AND remote_id IS NULL AND local_path IS NOT NULL ORDER BY name",
      )
      .all() as { id: string; name: string; path: string }[],
  remoteOf(id) {
    const root = remoteProjectOf(id);
    if (!root) return null;
    const connection = remoteById(root.remoteId);
    return { ...root, label: connection.label, target: targetOf(connection) };
  },
};

/** 目录留在远端，本地只补一条身份行；`local_path` 是远端 POSIX 路径。 */
export async function importRemoteProject(
  remoteId: unknown,
  path: unknown,
  name?: unknown,
): Promise<WorkspaceEntry> {
  const connection = remoteById(z.string().uuid().parse(remoteId));
  const remotePath = z
    .string()
    .min(1)
    .max(4096)
    .refine((value) => value.startsWith('/') && !value.includes('\0'), {
      message: '远端项目路径必须是绝对路径',
    })
    .refine((value) => value === value.trim(), { message: '路径首尾不能有空白' })
    .transform((value) => posix.normalize(value).replace(/\/+$/, '') || '/')
    .parse(path);
  const projectName = nameSchema.optional().parse(name || undefined);
  const location = await locateRemote(targetOf(connection), remotePath);
  if (location.kind !== 'directory') throw new Error(`远端目录不存在：${remotePath}`);
  const database = hostPorts().database();
  const existing = database
    .prepare(
      `SELECT ${entryColumns}, local_path AS path FROM workspace_entries
       WHERE remote_id=? AND local_path=? AND kind='project'`,
    )
    .get(connection.id, remotePath) as WorkspaceEntry | undefined;
  if (existing) return existing;
  const id = randomUUID();
  database
    .prepare(
      `INSERT INTO workspace_entries (id, parent_id, name, kind, local_path, remote_id, updated_at)
       VALUES (?, NULL, ?, 'project', ?, ?, ?)`,
    )
    .run(
      id,
      projectName ?? (posix.basename(remotePath) || remotePath),
      remotePath,
      connection.id,
      new Date().toISOString(),
    );
  return entry(id);
}

export function resolveWorkspaceAsset(id: string, ref: string) {
  const remote = parseRemoteNodeId(id);
  const local = remote ? undefined : entry(id);
  const source = remote?.path ?? (local?.kind === 'file' ? entryLocalPath(local) : undefined);
  if (!source || formatByName(source) !== 'markdown')
    throw new Error('只有 Markdown 文件可以引用图片');

  const url = /^file:/i.test(ref) ? new URL(ref) : null;
  if (url?.host) throw new Error('不支持文件共享地址');
  const filename = url
    ? fileURLToPath(url, { windows: !remote && process.platform === 'win32' })
    : decodeURIComponent(ref.split(/[?#]/, 1)[0]!).replaceAll('\\', '/');
  if (/^[\\/]{2}/.test(filename) || filename.includes('\0')) throw new Error('文件路径无效');
  const mime = imageMimeOf(filename);
  if (!mime) throw new Error('不支持的图片格式');

  // 图片相对于文档所在机器和目录解析，允许跨项目，但不能借远端文档读取本机图片。
  if (remote) {
    const project = remoteProjectOf(id);
    if (!project) throw new Error('找不到远程项目');
    return {
      path: posix.resolve(posix.dirname(remote.path), filename),
      mime,
      remoteId: project.remoteId,
    };
  }
  const path = resolve(dirname(source), filename);
  return { path, mime, remoteId: null };
}

export function saveNoteImage(id: string, name: string, bytes: Uint8Array): string {
  prepareStorage();
  const item = entry(id);
  if (item.kind !== 'file' || localFileFormat(entryLocalPath(item)) !== 'markdown')
    throw new Error('只有 Markdown 文件可以插入图片');
  const noteDir = dirname(entryLocalPath(item));
  const extension = pastedImageExtension(name, bytes);
  for (let index = 0; ; index += 1) {
    const filename = `image${index ? `-${index}` : ''}${extension}`;
    try {
      writeFileSync(join(noteDir, filename), bytes, { flag: 'wx' });
      return filename;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

function carryNoteAssets(fromFile: string, toFile: string, text: string): void {
  const fromDir = dirname(fromFile);
  const toDir = dirname(toFile);
  if (fromDir === toDir) return;
  const root = join(hostPorts().paths.storage(), 'workspace');
  const inside = (path: string) => {
    const within = relative(root, path);
    return !within.startsWith('..') && !isAbsolute(within);
  };
  for (const ref of matchMarkdownImageRefs(text)) {
    if (!isRelativeAssetPath(ref.path)) continue;
    const relativePath = decodeAssetPath(ref.path);
    const source = join(fromDir, ...relativePath.split('/'));
    if (!existsSync(source) || !statSync(source).isFile()) continue;
    if (!inside(source)) continue;
    const target = join(toDir, ...relativePath.split('/'));
    if (existsSync(target) || !inside(target)) continue;
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target, constants.COPYFILE_EXCL);
  }
}

/** 项目目录只由 main 根据条目身份解析：条目必须是项目（升格后带数据库行），
 * 纯路径文件夹与文件不能经此入口打开。 */
export function projectDirectory(id: unknown): string {
  const projectId = workspaceEntryIdSchema.parse(id);
  prepareStorage();
  const item = entry(projectId);
  if (item.kind !== 'project') throw new Error('只有项目可以使用此入口');
  if (remoteProjectOf(projectId)) throw new Error('远程项目没有本地目录');
  const path = entryLocalPath(item);
  if (!statSync(path).isDirectory()) throw new Error('项目目录不存在');
  return path;
}

/** 本地项目给出磁盘目录，远程项目给出远端路径与连接，避免把远端路径当本地目录用。 */
export function projectLocation(
  id: unknown,
): { kind: 'local'; path: string } | { kind: 'remote'; remoteId: string; path: string } {
  const projectId = workspaceEntryIdSchema.parse(id);
  const root = remoteProjectOf(projectId);
  if (root) return { kind: 'remote', remoteId: root.remoteId, path: root.path };
  return { kind: 'local', path: projectDirectory(projectId) };
}

function setting(key: string): string | null {
  return (
    (
      hostPorts()
        .database()
        .prepare('SELECT value FROM workspace_settings WHERE key=?')
        .get(key) as { value: string } | undefined
    )?.value ?? null
  );
}

export function workspaceRootDirectory(): string {
  const root = join(hostPorts().paths.storage(), 'workspace');
  mkdirSync(root, { recursive: true });
  return root;
}

function containerPath(parentId: string | null): string {
  return parentId ? managedPath(entry(parentId))! : workspaceRootDirectory();
}

export function localExportDirectory(parentId: string | null): string {
  prepareStorage();
  if (parentId && remoteProjectOf(parentId)) throw new Error('请选择本地项目或文件夹');
  checkParent(parentId);
  return containerPath(parentId);
}

function managedPath(item: WorkspaceEntry): string | null {
  if (item.path) return item.path;
  if (item.kind !== 'project') return null;
  const stored = hostPorts()
    .database()
    .prepare('SELECT local_path AS path FROM workspace_entries WHERE id=?')
    .get(item.id) as { path: string | null };
  return stored.path;
}

/** 根目录迁移/移动后改写库里所有受管路径；须在调用方事务内执行。 */
function rewriteStoredPaths(from: string, to: string) {
  const db = hostPorts().database();
  const relocate = (path: string) => {
    const suffix = relative(from, path);
    return !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith(`..${sep}`)
      ? join(to, suffix)
      : path;
  };
  for (const table of ['workspace_entries', 'workspace_legacy_references']) {
    const rows = db
      .prepare(
        'SELECT id,local_path AS path FROM ' +
          table +
          ' WHERE local_path IS NOT NULL' +
          (table === 'workspace_entries' ? ' AND remote_id IS NULL' : ''),
      )
      .all() as { id: string; path: string }[];
    const update = db.prepare('UPDATE ' + table + ' SET local_path=? WHERE id=?');
    for (const row of rows) {
      const path = relocate(row.path);
      if (path !== row.path) update.run(path, row.id);
    }
  }
}

type PendingMove = {
  from: string;
  to: string;
  id: string;
  name: string;
  parentId: string | null;
  kind: string;
};

function finishMove(move: PendingMove) {
  const db = hostPorts().database();
  db.transaction(() => {
    rewriteStoredPaths(move.from, move.to);
    db.prepare(
      'UPDATE workspace_entries SET name=?, parent_id=?, kind=?, updated_at=? WHERE id=?',
    ).run(move.name, move.parentId, move.kind, new Date().toISOString(), move.id);
    db.prepare("DELETE FROM workspace_settings WHERE key='workspace-pending-move'").run();
  })();
}

export function prepareStorage() {
  const pending = setting('workspace-pending-move');
  if (pending) {
    const move: PendingMove = JSON.parse(pending);
    if (!existsSync(move.from) && existsSync(move.to)) finishMove(move);
    else if (existsSync(move.from) && !existsSync(move.to))
      hostPorts()
        .database()
        .prepare("DELETE FROM workspace_settings WHERE key='workspace-pending-move'")
        .run();
    else throw new Error('文件移动尚未恢复，请检查原路径和目标路径，暂不继续修改文件。');
  }
}

export function getWorkspaceState(parentId?: string | null): WorkspaceState {
  prepareStorage();
  const stored = hostPorts()
    .database()
    .prepare(`SELECT ${entryColumns}, local_path AS path FROM workspace_entries`)
    .all() as WorkspaceEntry[];
  const root = containerPath(null);
  const entries: WorkspaceEntry[] = [];
  const paths = new Map(
    stored.filter((item) => !item.remoteId && item.path).map((item) => [resolve(item.path!), item]),
  );
  const visited = new Set<string>();
  const scan = (path: string, parent: string | null) => {
    path = resolve(path);
    if (visited.has(path)) return;
    let item: WorkspaceEntry;
    try {
      item = fileEntry(path, parent, paths.get(path));
    } catch {
      return;
    }
    visited.add(path);
    entries.push(item);
    if (parentId !== undefined) return;
    if (item.kind !== 'folder' && item.kind !== 'project') return;
    scanChildren(path, item.id);
  };
  const skipDirectory = (path: string) => ['node_modules', '.git'].includes(basename(path));
  const scanChildren = (path: string, id: string) => {
    if (skipDirectory(path)) return;
    let children;
    try {
      children = readdirSync(path, { withFileTypes: true });
    } catch {
      return;
    }
    for (const child of children) {
      if (child.isSymbolicLink()) continue;
      scan(join(path, child.name), id);
    }
  };
  const isDirectory = (path: string) => {
    try {
      return lstatSync(path).isDirectory();
    } catch {
      return false;
    }
  };
  // 先按路径确认归属，再从项目根逐级检查，避免穿过目录链接访问其他项目。
  const hasParent = (path: string) => {
    const parents: string[] = [];
    let dir = dirname(path);
    while (!skipDirectory(dir)) {
      if (dir === root || paths.has(dir)) return parents.reverse().every(isDirectory);
      if (dir === dirname(dir)) return false;
      parents.push(dir);
      dir = dirname(dir);
    }
    return false;
  };
  if (typeof parentId === 'string') {
    const registered = stored.find((item) => !item.remoteId && item.id === parentId);
    if (registered?.path) scanChildren(registered.path, parentId);
    else if (
      isAbsolute(parentId) &&
      resolve(parentId) === parentId &&
      !paths.has(parentId) &&
      hasParent(parentId) &&
      isDirectory(parentId)
    ) {
      scanChildren(parentId, parentId);
    }
  } else {
    for (const child of readdirSync(root, { withFileTypes: true }))
      if (!child.isSymbolicLink()) scan(join(root, child.name), null);
    for (const path of paths.keys())
      if (!visited.has(path) && (parentId === undefined || !hasParent(path))) scan(path, null);
    for (const item of stored) if (item.remoteId) entries.push({ ...item, parentId: null });
  }
  return {
    entries,
    directory: hostPorts().paths.storage(),
  };
}

export function entry(id: string): WorkspaceEntry {
  workspaceEntryIdSchema.parse(id);
  if (isAbsolute(id)) {
    const stored = hostPorts()
      .database()
      .prepare(
        `SELECT ${entryColumns}, local_path AS path FROM workspace_entries WHERE local_path=? AND remote_id IS NULL`,
      )
      .get(resolve(id)) as WorkspaceEntry | undefined;
    return fileEntry(resolve(id), stored?.parentId ?? null, stored);
  }
  const item = hostPorts()
    .database()
    .prepare(`SELECT ${entryColumns}, local_path AS path FROM workspace_entries WHERE id=?`)
    .get(id) as WorkspaceEntry | undefined;
  if (!item) throw new Error('内容不存在');
  return item;
}

export const remoteProjectIds = (remoteId: string) =>
  (
    hostPorts()
      .database()
      .prepare("SELECT id FROM workspace_entries WHERE remote_id=? AND kind='project'")
      .all(remoteId) as { id: string }[]
  ).map((project) => project.id);

function fileEntry(
  path: string,
  parentId: string | null = null,
  stored?: WorkspaceEntry,
): WorkspaceEntry {
  const stats = statSync(path);
  if (!stats.isDirectory() && !stats.isFile()) throw new Error('条目不是普通文件');
  return {
    id: stored?.id ?? path,
    parentId,
    name: basename(path),
    kind: stats.isDirectory() ? (stored?.kind ?? 'folder') : 'file',
    path,
    updatedAt: stats.mtime.toISOString(),
  };
}

function checkParent(parentId: string | null, movingId?: string) {
  if (parentId && movingId) {
    const from = entryLocalPath(entry(movingId));
    const target = entryLocalPath(entry(parentId));
    const suffix = relative(from, target);
    if (!suffix || (!isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith(`..${sep}`)))
      throw new Error('不能移入自身或子文件夹');
  }
  const seen = new Set<string>();
  let current = parentId;
  while (current) {
    if (current === movingId || seen.has(current)) throw new Error('不能移入自身或子文件夹');
    seen.add(current);
    const parent = entry(current);
    if (parent.kind !== 'folder' && parent.kind !== 'project')
      throw new Error('请选择一个文件夹或项目');
    current = parent.parentId;
  }
}

function remoteLocation(id: string) {
  const project = remoteProjectOf(id);
  const node = parseRemoteNodeId(id);
  if (node && !project) throw new Error('只能访问远程项目目录之内的路径');
  if (!project) return null;
  const root = project.path.replace(/\/+$/, '') || '/';
  const path = posix.normalize(node?.path ?? root);
  if (!withinRemotePath(root, path)) throw new Error('只能访问远程项目目录之内的路径');
  return {
    project,
    path,
    fs: workspaceFileSystem({ target: targetOf(remoteById(project.remoteId)), root }),
  };
}

/** 只解析到工作台文件，链接不能调用操作系统的默认程序。 */
export async function resolveDocumentLink({ id, href }: { id: string; href: string }) {
  const remote = parseRemoteNodeId(id);
  const fileUrl = /^file:/i.test(href) ? new URL(href) : null;
  if (fileUrl && (fileUrl.host || remote)) throw new Error('只能打开本机的文件链接');
  const path = fileUrl ? fileURLToPath(fileUrl) : decodeURIComponent(href);
  if (/^[\\/]{2}/.test(path) || path.includes('\0')) throw new Error('文件路径无效');
  let target: string;
  if (remote) {
    const project = remoteProjectOf(id);
    if (!project) throw new Error('找不到远程项目');
    const destination =
      path.startsWith('/') && !withinRemotePath(project.path, path)
        ? posix.join(project.path, path)
        : posix.resolve(posix.dirname(remote.path), path);
    target = remoteNodeId(remote.projectId, destination);
  } else {
    const source = await workspaceFilePath(id);
    // 项目里的 /docs/… 优先从项目根目录查找，file: 始终按本机绝对路径处理。
    const project = !fileUrl && path.startsWith('/') ? localProjectOf(source) : undefined;
    const inProject = project && join(project.path, path);
    target = inProject && existsSync(inProject) ? inProject : resolve(dirname(source), path);
  }
  try {
    const item = await inspectWorkspaceEntry(target);
    if (item.kind !== 'file') throw new Error('链接指向的不是文件');
    return item.id;
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''))
      throw new Error(`找不到文件“${basename(path)}”`);
    throw error;
  }
}

export async function inspectWorkspaceEntry(id: string): Promise<WorkspaceEntry> {
  workspaceEntryIdSchema.parse(id);
  const remote = remoteLocation(id);
  if (!remote) {
    const item = entry(id);
    if (item.kind === 'project' || !item.path) return item;
    const parent = dirname(item.path);
    if (parent === workspaceRootDirectory() || parent === item.path)
      return { ...item, parentId: null };
    const stored = hostPorts()
      .database()
      .prepare('SELECT id FROM workspace_entries WHERE local_path=? AND remote_id IS NULL')
      .get(parent) as { id: string } | undefined;
    return { ...item, parentId: stored?.id ?? parent };
  }
  if (id === remote.project.id) return entry(id);
  await remote.fs.directory(posix.dirname(remote.path));
  const [info] = await remote.fs.inspect([remote.path]);
  if (!info?.exists) throw new Error('文件不存在');
  const parent = posix.dirname(remote.path);
  return {
    id: remoteNodeId(remote.project.id, remote.path),
    parentId:
      parent === remote.project.path ? remote.project.id : remoteNodeId(remote.project.id, parent),
    path: remote.path,
    name: posix.basename(remote.path),
    kind: info.directory ? 'folder' : 'file',
    remoteId: remote.project.remoteId,
    updatedAt: '',
  };
}

export async function createWorkspaceEntry(input: WorkspaceCreateInput): Promise<WorkspaceEntry> {
  const parsed = z
    .object({
      parentId: workspaceEntryIdSchema.nullable(),
      name: nameSchema,
      kind: z.enum(['folder', 'project', 'file']),
      text: z.string().optional(),
    })
    .parse(input);
  if (parsed.text !== undefined) checkTextSaveSize(parsed.text);
  prepareStorage();
  const remote = parsed.parentId ? remoteLocation(parsed.parentId) : null;
  if (parsed.kind === 'project' && remote) throw new Error('请通过项目入口登记远端项目');
  if (!remote) checkParent(parsed.parentId);
  const db = hostPorts().database();
  if (parsed.kind === 'folder' || parsed.kind === 'file') {
    const fs = remote?.fs ?? workspaceFileSystem();
    const parent = remote?.path ?? containerPath(parsed.parentId);
    const created = await createFilePath(fs, parent, parsed.name, parsed.kind, parsed.text);
    const directory = fs.path.dirname(created.path);
    if (remote)
      return {
        ...created,
        id: remoteNodeId(remote.project.id, created.path),
        parentId:
          directory === remote.project.path
            ? remote.project.id
            : remoteNodeId(remote.project.id, directory),
        name: fs.path.basename(created.path),
        remoteId: remote.project.remoteId,
        updatedAt: new Date().toISOString(),
      };
    return fileEntry(created.path, directory === parent ? parsed.parentId : directory);
  }
  const id = randomUUID();
  const path = availablePath(containerPath(parsed.parentId), parsed.name, true);
  parsed.name = basename(path);
  mkdirSync(path);
  db.transaction(() => {
    db.prepare(
      `INSERT INTO workspace_entries (id, parent_id, name, kind, local_path, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      parsed.parentId && !isAbsolute(parsed.parentId) ? parsed.parentId : null,
      parsed.name,
      parsed.kind,
      path,
      new Date().toISOString(),
    );
  })();
  return entry(id);
}

/** 目录留在原处，只补一条项目身份行；重命名、移动都会真的动这个目录。 */
export function linkProjectFolder(path: unknown): WorkspaceEntry {
  const resolved = resolve(z.string().min(1).max(32_767).parse(path));
  prepareStorage();
  if (!statSync(resolved, { throwIfNoEntry: false })?.isDirectory())
    throw new Error('请选择一个文件夹');
  if (resolved === resolve(containerPath(null)))
    throw new Error('这是 Dela 的工作区目录本身，请在其中新建项目');
  const db = hostPorts().database();
  const existing = db
    .prepare(
      `SELECT ${entryColumns}, local_path AS path FROM workspace_entries WHERE local_path=? AND kind='project' AND remote_id IS NULL`,
    )
    .get(resolved) as WorkspaceEntry | undefined;
  if (existing) return existing;
  const id = randomUUID();
  db.prepare(
    `INSERT INTO workspace_entries (id, parent_id, name, kind, local_path, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, null, basename(resolved) || resolved, 'project', resolved, new Date().toISOString());
  return entry(id);
}

export async function updateWorkspaceEntry(
  id: string,
  input: unknown,
): Promise<WorkspaceEntryUpdate> {
  prepareStorage();
  const parsed = z
    .object({
      name: nameSchema.optional(),
      parentId: workspaceEntryIdSchema.nullable().optional(),
      kind: z.enum(['folder', 'project']).optional(),
    })
    .strict()
    .parse(input);
  const current = await inspectWorkspaceEntry(id);
  const remote = remoteLocation(id);
  if (remote) {
    if (id === remote.project.id) {
      if (parsed.parentId !== undefined || parsed.kind) throw new Error('远程项目不能移动');
      if (parsed.name !== undefined)
        hostPorts()
          .database()
          .prepare('UPDATE workspace_entries SET name=?, updated_at=? WHERE id=?')
          .run(parsed.name, new Date().toISOString(), id);
      return { id };
    }
    if (parsed.kind) throw new Error('请通过项目入口登记远端项目');
    const parent = parsed.parentId === undefined ? current.parentId : parsed.parentId;
    const destination = parent ? remoteLocation(parent) : null;
    if (!destination || destination.project.id !== remote.project.id)
      throw new Error('请选择同一项目内的文件夹；跨本地与远端请使用上传或下载');
    const from = remote.path;
    const to = posix.join(destination.path, remote.fs.name(parsed.name ?? current.name));
    await validateFileMove(remote.fs, from, to);
    if (from !== to) {
      assertNoContainedProjects(from, remote.project.remoteId);
      await remote.fs.move(from, to);
      remote.fs.changed(posix.dirname(from));
      remote.fs.changed(posix.dirname(to));
    }
    return {
      id: remoteNodeId(remote.project.id, to),
      ...(from !== to
        ? {
            fromPath: id,
            toPath: remoteNodeId(remote.project.id, to),
          }
        : {}),
    };
  }
  if (parsed.parentId && remoteLocation(parsed.parentId))
    throw new Error('跨本地与远端请使用上传或下载');
  const fs = workspaceFileSystem();
  if (parsed.parentId !== undefined) checkParent(parsed.parentId, id);
  if (parsed.kind && current.kind !== 'folder' && current.kind !== 'project')
    throw new Error('只有文件夹可以作为项目开展');
  if (parsed.kind === 'folder' && current.kind === 'project') assertNoChildProjects(current.id);
  const from = managedPath(current)!;
  const name = fs.name(parsed.name ?? current.name);
  const parentId = parsed.parentId === undefined ? current.parentId : parsed.parentId;
  let to = from;
  if (name !== current.name || parsed.parentId !== undefined) {
    const parent = parentId === current.parentId ? dirname(from) : containerPath(parentId);
    to = join(parent, name);
    if (parent === dirname(from) && name === current.name) to = from;
    await validateFileMove(fs, from, to);
    const move: PendingMove = {
      from,
      to,
      id,
      name,
      parentId: parentId && !isAbsolute(parentId) ? parentId : null,
      kind: parsed.kind ?? current.kind,
    };
    hostPorts()
      .database()
      .prepare("INSERT OR REPLACE INTO workspace_settings VALUES ('workspace-pending-move', ?)")
      .run(JSON.stringify(move));
    try {
      const noteText =
        current.kind === 'file' && localFileFormat(from) === 'markdown'
          ? readFileSync(from, 'utf8')
          : null;
      if (noteText !== null) carryNoteAssets(from, to, noteText);
      if (from !== to) await fs.move(from, to);
    } catch (error) {
      hostPorts()
        .database()
        .prepare("DELETE FROM workspace_settings WHERE key='workspace-pending-move'")
        .run();
      throw error;
    }
    finishMove(move);
  }
  if (!isAbsolute(id))
    hostPorts()
      .database()
      .prepare('UPDATE workspace_entries SET name=?, parent_id=?, kind=?, updated_at=? WHERE id=?')
      .run(
        name,
        parentId && !isAbsolute(parentId) ? parentId : null,
        parsed.kind ?? current.kind,
        new Date().toISOString(),
        id,
      );
  let nextId = isAbsolute(id) ? to : id;
  if (parsed.kind === 'project' && current.kind === 'folder') {
    if (isAbsolute(current.id)) {
      nextId = linkProjectFolder(to).id;
    } else {
      nextId = current.id;
      hostPorts()
        .database()
        .prepare("UPDATE workspace_entries SET kind='project' WHERE id=?")
        .run(nextId);
    }
  } else if (parsed.kind === 'folder' && current.kind === 'project') {
    detachProjectSessions(current.id);
    hostPorts().database().prepare('DELETE FROM workspace_entries WHERE id=?').run(current.id);
    nextId = to;
  }
  return { id: nextId, ...(from !== to ? { fromPath: from, toPath: to } : {}) };
}

export async function copyWorkspaceEntry(id: string, parentId: string | null): Promise<void> {
  const source = await inspectWorkspaceEntry(id);
  const target = parentId ? remoteLocation(parentId) : null;
  const remote = remoteLocation(id);
  if (remote?.project.id !== target?.project.id) throw new Error('跨本地与远端请使用上传或下载');
  if (!remote || !target) {
    await importWorkspaceFiles(parentId, [entryLocalPath(source)]);
    return;
  }
  await target.fs.directory(target.path);
  const to = await importFilePath(target.fs, target.path, source.name, source.kind !== 'file');
  await validateFileMove(target.fs, remote.path, to);
  const session = helperSession(targetOf(remoteById(remote.project.remoteId)));
  try {
    const result = await session.exec(`cp -RnT -- ${shellQuote(remote.path)} ${shellQuote(to)}`, {
      cwd: remote.project.path,
    });
    if (result.code !== 0 || result.state !== 'exited')
      throw new Error(`远端复制失败，请检查 ${to}`);
  } finally {
    target.fs.changed(target.path);
  }
}

export async function importWorkspaceFiles(
  parentId: string | null,
  paths: string[],
): Promise<WorkspaceEntry[]> {
  const remote = parentId ? remoteLocation(parentId) : null;
  if (remote) {
    await remote.fs.directory(remote.path);
    const target = targetOf(remoteById(remote.project.remoteId));
    const imported: string[] = [];
    try {
      for (const source of paths) {
        const info = await lstat(source);
        if (!info.isFile() && !info.isDirectory())
          throw new Error(`不是普通文件或文件夹：${source}`);
        const path = await importFilePath(
          remote.fs,
          remote.path,
          basename(source),
          info.isDirectory(),
        );
        if (info.isDirectory()) await helperSession(target).uploadDirectory(path, source);
        else await helperSession(target).uploadFile(path, source, true);
        imported.push(path);
      }
      return await Promise.all(
        imported.map((path) => inspectWorkspaceEntry(remoteNodeId(remote.project.id, path))),
      );
    } catch (error) {
      for (const path of imported) await remote.fs.remove(path);
      throw error;
    } finally {
      remote.fs.changed(remote.path);
    }
  }
  checkParent(parentId);
  prepareStorage();
  const directory = containerPath(parentId);
  const imported: string[] = [];
  try {
    for (const source of paths) {
      const info = await lstat(source);
      const path = await importFilePath(
        workspaceFileSystem(),
        directory,
        basename(source),
        info.isDirectory(),
      );
      if (info.isDirectory()) {
        const suffix = relative(await realpath(source), await realpath(directory));
        if (!suffix || (!isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith(`..${sep}`)))
          throw new Error('不能把文件夹复制到自身或子文件夹');
        await mkdir(path);
        imported.push(path);
        for (const name of await readdir(source)) {
          await cp(join(source, name), join(path, name), {
            recursive: true,
            force: false,
            errorOnExist: true,
            filter: async (item) => {
              const entry = await lstat(item);
              if (!entry.isDirectory() && !entry.isFile()) {
                throw new Error(`文件夹包含不支持复制的条目：${item}`);
              }
              return true;
            },
          });
        }
      } else {
        if (!info.isFile()) throw new Error(`不是普通文件：${source}`);
        await copyFile(source, path, constants.COPYFILE_EXCL);
        imported.push(path);
      }
    }
    return imported.map((path) => fileEntry(path, parentId));
  } catch (error) {
    for (const path of imported) await rm(path, { recursive: true, force: true });
    throw error;
  }
}

const streamedFormats = new Set(['pdf', 'docx', 'xlsx', 'pptx']);

export function workspacePreviewPath(id: string): string {
  prepareStorage();
  const item = entry(workspaceEntryIdSchema.parse(id));
  if (item.kind !== 'file') throw new Error('文档不是可预览文件');
  const path = entryLocalPath(item);
  if (!streamedFormats.has(localFileFormat(path))) throw new Error('文档不是可预览文件');
  return path;
}

export async function workspaceFilePath(id: string): Promise<string> {
  prepareStorage();
  const item = entry(workspaceEntryIdSchema.parse(id));
  if (item.kind !== 'file') throw new Error('条目不是文件');
  const path = entryLocalPath(item);
  if (!statSync(path).isFile()) throw new Error('文件不存在');
  return path;
}

export async function readWorkspaceEntry(id: string): Promise<DocumentContent> {
  prepareStorage();
  const item = entry(id);
  if (item.kind !== 'file') throw new Error('请选择要打开的文档');
  const path = entryLocalPath(item);
  return readLocalDocument(path, item.name, 'dela-resource://workspace/' + encodeURIComponent(id));
}

export function readLocalDocument(path: string, name: string, source: string): DocumentContent {
  const format = localFileFormat(path);
  const stats = statSync(path);
  const version = `${stats.mtimeMs}-${stats.size}`;
  if (format === 'markdown' || format === 'text') {
    const read = readLocalText(path, format);
    if (read.kind === 'binary') return { title: name, format: 'binary', revision: version };
    return {
      title: name,
      format: read.format,
      text: read.text,
      ...textDisplayOptions(read.text, read.byteLength),
      revision: textRevision(read.text),
    };
  }
  if (format === 'binary') return { title: name, format, revision: version };
  if (streamedFormats.has(format)) {
    const previewUrl = `${source}?v=${version}`;
    if (format === 'pdf')
      return {
        title: name,
        format,
        previewUrl,
        mime: 'application/pdf',
        revision: version,
      };
    return {
      title: name,
      format,
      previewUrl,
      mime: officeZipMime[format as 'docx' | 'xlsx' | 'pptx'],
      revision: version,
    };
  }
  if (stats.size > IMAGE_READ_MAX_BYTES) throw new Error('图片较大，请在外部应用中打开');
  return {
    title: name,
    format,
    bytes: new Uint8Array(readFileSync(path)),
    mime: imageMimeOf(path),
    revision: version,
  };
}

export function saveWorkspaceNote(id: string, text: string, revision: string): string {
  prepareStorage();
  const item = entry(id);
  if (item.kind !== 'file') throw new Error('只有文本文件可以编辑');
  const path = entryLocalPath(item);
  const format = localFileFormat(path);
  if (format !== 'markdown' && format !== 'text') throw new Error('只有文本文件可以编辑');
  const next = writeLocalText(path, text, revision);
  if (!isAbsolute(id))
    hostPorts()
      .database()
      .prepare('UPDATE workspace_entries SET updated_at=? WHERE id=?')
      .run(new Date().toISOString(), id);
  return next;
}

/** 级联删不掉子项目名下的会话，所以先拒绝并点名。 */
function assertNoChildProjects(projectId: string): void {
  const children = hostPorts()
    .database()
    .prepare("SELECT name FROM workspace_entries WHERE parent_id=? AND kind='project'")
    .all(projectId) as { name: string }[];
  if (children.length)
    throw new Error(
      `项目下还有项目（${children.map((child) => child.name).join('、')}），请先移除它们`,
    );
}

function assertNoContainedProjects(path: string, remoteId: string | null = null) {
  const projects = hostPorts()
    .database()
    .prepare(
      "SELECT name, local_path AS path FROM workspace_entries WHERE kind='project' AND remote_id IS ? AND local_path IS NOT NULL",
    )
    .all(remoteId) as { name: string; path: string }[];
  const pathRelative = remoteId ? posix.relative : relative;
  const separator = remoteId ? '/' : sep;
  const absolute = remoteId ? posix.isAbsolute : isAbsolute;
  const contained = projects.filter((project) => {
    const suffix = pathRelative(path, project.path);
    return !absolute(suffix) && suffix !== '..' && !suffix.startsWith(`..${separator}`);
  });
  if (contained.length)
    throw new Error(
      `目录中有已登记项目（${contained.map((project) => project.name).join('、')}），请先移除这些项目的登记`,
    );
}

export async function removeWorkspaceEntry(value: unknown): Promise<void> {
  const id = workspaceEntryIdSchema.parse(value);
  const item = await inspectWorkspaceEntry(id);
  const remote = remoteLocation(id);
  if (remote && id !== remote.project.id) {
    assertNoContainedProjects(remote.path, remote.project.remoteId);
    await remote.fs.remove(remote.path);
    remote.fs.changed(posix.dirname(remote.path));
    return;
  }
  if (item.kind === 'project') {
    if (id !== item.id) throw new Error('此目录已经是项目，请单独移除项目');
    assertNoChildProjects(item.id);
    // 「移除项目」＝项目终结：名下会话（含归档）一并删除，目录与文件保留。
    // 动态导入避开 agent/session → workspace/api 的环。
    const { deleteSession } = await import('@dela-agent/harness/commands');
    const { invalidateSessions } = await import('@dela-agent/harness/runs');
    for (const sessionId of projectSessionIds(item.id)) await deleteSession(sessionId);
    invalidateSessions();
    hostPorts().database().prepare('DELETE FROM workspace_entries WHERE id=?').run(item.id);
    return;
  }
  const path = entryLocalPath(item);
  assertNoContainedProjects(path);
  await workspaceFileSystem().remove(path);
}
