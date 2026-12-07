import { mkdtemp, mkdir, readFile, writeFile, rm, lstat, utimes } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '../../../core/test/host-mock';
import type { PanResult } from '../contract';
import type { Pan, PanFile } from './api';

const workspace = vi.hoisted(() => ({
  projects: [] as { id: string; name: string; path: string }[],
  root: '',
  settings: new Map<string, string>(),
}));
vi.mock('../../../modules/workspace', () => ({
  workspaceProjects: { local: () => workspace.projects },
  workspaceRootDirectory: () => workspace.root,
  projectLocation: (id: string) => ({
    kind: 'local',
    path: workspace.projects.find((item) => item.id === id)!.path,
  }),
  createWorkspaceEntry: (input: { name: string }) => {
    const project = {
      id: crypto.randomUUID(),
      name: input.name,
      path: `${workspace.root}/${crypto.randomUUID()}`,
    };
    require('node:fs').mkdirSync(project.path);
    workspace.projects.push(project);
    return project;
  },
}));
vi.mock('../../../modules/settings', () => ({
  readSetting: (key: string) => workspace.settings.get(key),
  writeSetting: (key: string, value: string) => workspace.settings.set(key, value),
}));
import { excluded, safeLocalPath, syncProjectFiles, synchronize, validPath } from './sync';

let root: string;
let local: string;
let cloud: Map<string, Buffer>;
let directories: Set<string>;
let modified: Map<string, string>;
let client: Pan;
const directory = 'Golang Learning';
const digest = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const signal = () => new AbortController().signal;
const result = (): PanResult => ({
  uploaded: 0,
  downloaded: 0,
  imported: 0,
  skipped: 0,
  issues: [],
  cancelled: false,
});
const remotePath = (path: string) => `Dela/projects/${directory}/files/${path}`;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dela-pan-test-'));
  local = join(root, 'project');
  await mkdir(local);
  await mkdir(join(root, 'appdata'));
  workspace.root = root;
  workspace.projects = [];
  workspace.settings.clear();
  provideTestHostPorts({
    paths: { userData: () => join(root, 'appdata'), temp: () => root, storage: () => root },
  });
  cloud = new Map();
  modified = new Map();
  directories = new Set();
  client = {
    spaceKey: 'test-space',
    info: async (path) => {
      const value = cloud.get(path);
      if (value)
        return {
          name: posix.basename(path),
          type: 'file',
          localModificationTime: modified.get(path) ?? time(100).toISOString(),
        };
      return directories.has(path) ? { name: posix.basename(path), type: 'dir' } : null;
    },
    list: async (path) => {
      const entries: PanFile[] = [];
      for (const directory of directories)
        if (posix.dirname(directory) === path)
          entries.push({ name: posix.basename(directory), type: 'dir' });
      for (const key of cloud.keys())
        if (posix.dirname(key) === path)
          entries.push({
            name: posix.basename(key),
            type: 'file',
            localModificationTime: modified.get(key) ?? time(100).toISOString(),
          });
      return entries;
    },
    mkdir: async (path) => {
      directories.add(path);
    },
    readJson: async (path) => JSON.parse(cloud.get(path)!.toString()) as unknown,
    download: async (path, target) => {
      const bytes = cloud.get(path)!;
      await writeFile(target, bytes, { flag: 'wx' });
      return digest(bytes);
    },
    upload: async (path, source, hash, overwrite) => {
      const bytes = typeof source === 'string' ? await readFile(source) : source;
      expect(digest(bytes)).toBe(hash);
      if (cloud.has(path) && !overwrite) throw new Error('云盘同名文件');
      cloud.set(path, bytes);
      modified.set(
        path,
        typeof source === 'string'
          ? (await lstat(source)).mtime.toISOString()
          : new Date().toISOString(),
      );
    },
  };
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const time = (age: number) => new Date(1_700_000_000_000 + age * 1000);
async function localFile(path: string, text: string, age: number) {
  const target = join(local, path);
  await writeFile(target, text);
  await utimes(target, time(age), time(age));
}
function remoteFile(path: string, text: string, age: number) {
  cloud.set(remotePath(path), Buffer.from(text));
  modified.set(remotePath(path), time(age).toISOString());
}

it.each([
  { direction: 'upload', localAge: 200, remoteAge: 100, text: 'local edit' },
  { direction: 'upload', localAge: 100, remoteAge: 200, text: 'cloud edit' },
  { direction: 'upload', localAge: 100, remoteAge: 100, text: 'local edit' },
  { direction: 'pull', localAge: 200, remoteAge: 100, text: 'local edit' },
  { direction: 'pull', localAge: 100, remoteAge: 200, text: 'cloud edit' },
  { direction: 'pull', localAge: 100, remoteAge: 100, text: 'cloud edit' },
] as const)(
  'compares saved times on $direction ($localAge / $remoteAge)',
  async ({ direction, localAge, remoteAge, text }) => {
    await localFile('课程.txt', 'local edit', localAge);
    await localFile('local-only.txt', 'local only', 100);
    await localFile('.env', 'SECRET', 100);
    remoteFile('课程.txt', 'cloud edit', remoteAge);
    remoteFile('cloud-only.txt', 'cloud only', 100);
    const completed = result();
    await syncProjectFiles(client, local, directory, direction, signal(), completed, () => {});
    expect(completed.issues).toEqual([]);
    if (direction === 'upload') {
      expect(cloud.get(remotePath('课程.txt'))!.toString()).toBe(text);
      expect(cloud.get(remotePath('local-only.txt'))!.toString()).toBe('local only');
      expect(cloud.has(remotePath('.env'))).toBe(false);
    } else {
      expect(await readFile(join(local, '课程.txt'), 'utf8')).toBe(text);
      expect((await lstat(join(local, '课程.txt'))).mtimeMs).toBe(
        time(Math.max(localAge, remoteAge)).getTime(),
      );
      expect(await readFile(join(local, 'cloud-only.txt'), 'utf8')).toBe('cloud only');
    }
    expect(await readFile(join(local, 'local-only.txt'), 'utf8')).toBe('local only');
    expect(cloud.get(remotePath('cloud-only.txt'))!.toString()).toBe('cloud only');
  },
);

it('uses project names and imports all registered projects only once', async () => {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  await localFile('main.go', 'source', 100);
  const uploaded = result();
  await synchronize(client, 'upload', project.id, signal(), uploaded, () => {});
  expect(uploaded.issues).toEqual([]);
  expect(JSON.parse(cloud.get(`Dela/projects/${directory}/project.json`)!.toString())).toEqual({
    format: 'dela-project',
    version: 2,
    uploadedAt: expect.any(String),
  });
  expect(cloud.get(remotePath('main.go'))!.toString()).toBe('source');
  remoteFile('main.go', 'cloud replacement', 200);
  await synchronize(client, 'pull', undefined, signal(), result(), () => {});
  expect(await readFile(join(local, 'main.go'), 'utf8')).toBe('cloud replacement');
  workspace.projects = [];
  const imported = result();
  await synchronize(client, 'pull', undefined, signal(), imported, () => {});
  expect(imported.issues).toEqual([]);
  expect(imported.imported).toBe(1);
  expect(workspace.projects[0]!.name).toBe(directory);
  expect(await readFile(join(workspace.projects[0]!.path, 'main.go'), 'utf8')).toBe(
    'cloud replacement',
  );
  const repeated = result();
  await synchronize(client, 'pull', undefined, signal(), repeated, () => {});
  expect(repeated.imported).toBe(0);
  expect(repeated.downloaded).toBe(0);
  expect(repeated.issues).toEqual([]);
});

it('requires a pull after another device uploads, then allows newer local files to upload', async () => {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  await localFile('main.go', 'first upload', 100);
  await synchronize(client, 'upload', project.id, signal(), result(), () => {});
  const markerPath = `Dela/projects/${directory}/project.json`;
  const nextUpload = new Date(Date.now() + 1000).toISOString();
  cloud.set(
    markerPath,
    Buffer.from(JSON.stringify({ format: 'dela-project', version: 2, uploadedAt: nextUpload })),
  );
  remoteFile('main.go', 'another device', 200);
  await localFile('main.go', 'newest local', 300);
  await expect(
    synchronize(client, 'upload', project.id, signal(), result(), () => {}),
  ).rejects.toThrow('先拉取');
  expect(cloud.get(remotePath('main.go'))!.toString()).toBe('another device');
  const pulled = result();
  await synchronize(client, 'pull', project.id, signal(), pulled, () => {});
  expect(pulled.issues).toEqual([]);
  expect(await readFile(join(local, 'main.go'), 'utf8')).toBe('newest local');
  const uploaded = result();
  await synchronize(client, 'upload', project.id, signal(), uploaded, () => {});
  expect(uploaded.issues).toEqual([]);
  expect(cloud.get(remotePath('main.go'))!.toString()).toBe('newest local');
  expect([...workspace.settings.values()][0]).not.toBe(nextUpload);
  workspace.settings.clear();
  await expect(
    synchronize(client, 'upload', project.id, signal(), result(), () => {}),
  ).rejects.toThrow('先拉取');
});

it('keeps the seen project version unchanged when pulling fails', async () => {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  await localFile('main.go', 'saved', 100);
  await synchronize(client, 'upload', project.id, signal(), result(), () => {});
  const seen = [...workspace.settings.values()][0];
  const markerPath = `Dela/projects/${directory}/project.json`;
  cloud.set(
    markerPath,
    Buffer.from(
      JSON.stringify({
        format: 'dela-project',
        version: 2,
        uploadedAt: new Date(Date.now() + 1000).toISOString(),
      }),
    ),
  );
  remoteFile('main.go', 'remote', 200);
  client.download = async (_path, target) => {
    await writeFile(target, 'partial');
    throw new Error('connection lost');
  };
  const pulled = result();
  await synchronize(client, 'pull', project.id, signal(), pulled, () => {});
  expect(pulled.issues).toHaveLength(1);
  expect([...workspace.settings.values()][0]).toBe(seen);
  expect(await readFile(join(local, 'main.go'), 'utf8')).toBe('saved');
  expect(pulled.downloaded).toBe(0);
  await expect(
    synchronize(client, 'upload', project.id, signal(), result(), () => {}),
  ).rejects.toThrow('先拉取');
});

it('preserves edits made while a download is in progress', async () => {
  await localFile('main.go', 'before', 50);
  cloud.set(remotePath('main.go'), Buffer.from('remote'));
  const download = client.download;
  client.download = async (path, target) => {
    await writeFile(join(local, 'main.go'), 'edited during transfer');
    return download(path, target);
  };
  const pulled = result();
  await syncProjectFiles(client, local, directory, 'pull', signal(), pulled, () => {});
  expect(await readFile(join(local, 'main.go'), 'utf8')).toBe('edited during transfer');
  expect(pulled.issues).toHaveLength(1);
});

it('rejects escaping paths, excludes credentials and refuses private app directories', async () => {
  for (const path of ['../outside', '/absolute', 'C:/secret', 'a\\b', 'a/../b', 'CON.txt', 'file.'])
    expect(validPath(path)).toBe(false);
  for (const path of [
    '.env',
    'src/.env.local',
    '.git/config',
    'node_modules/a.js',
    'cert.pem',
    '.ssh/config',
    '.npmrc',
  ])
    expect(excluded(path)).toBe(true);
  expect(excluded('Moments/课程笔记.md')).toBe(false);
  await expect(safeLocalPath(local, '../outside', true)).rejects.toThrow();
  await expect(
    syncProjectFiles(
      client,
      join(root, 'appdata'),
      directory,
      'upload',
      signal(),
      result(),
      () => {},
    ),
  ).rejects.toThrow('应用数据');
});
