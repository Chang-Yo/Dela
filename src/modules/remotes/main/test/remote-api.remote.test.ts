// 远程项目主进程链路的真机回归（假数据库 + 真实 helper）：需要 DELA_REMOTE_HOST（如 root@1.2.3.4），
// 由 pnpm test:remote 运行，不在默认 pnpm test 与 CI 里。
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const state = vi.hoisted(() => ({
  root: '',
  db: null as Database.Database | null,
}));
vi.mock('electron', () => ({
  app: {
    getPath: () => state.root,
    getAppPath: () => process.cwd(),
    isPackaged: false,
  },
  shell: { openPath: vi.fn() },
}));

import {
  browseRemote,
  listRemotes,
  prepareRemote,
  probeConnection,
  removeRemote,
  saveRemote,
} from '../api';
import { listRemoteDirectory, writeRemoteFile } from '../../../../core/remote/operations';
import { coreSchema } from '../../../../core/data/schema';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import { importRemoteProject, projectLocation, workspaceModule } from '../../../workspace';
import { remoteNodeId } from '../../contract';
import { remotesSchema } from '../../data/schema';
import { parentOf, targetOf } from '../api';
import { remoteReferences, searchRemote } from '../../../workspace/main/actions';
import { helperSession } from '../../../../core/remote/helper';

const host = process.env.DELA_REMOTE_HOST!;
const keyPath = process.env.DELA_REMOTE_KEY ?? null;
const testRoot = '/tmp/dela-api-test';

function createDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  for (const table of [
    ...remotesSchema.tables,
    ...workspaceModule.schema!.tables,
    ...coreSchema.tables,
  ])
    db.exec(table);
  return db;
}

beforeAll(async () => {
  state.root = mkdtempSync(join(tmpdir(), 'dela-remote-api-'));
  state.db = createDb();
  provideTestHostPorts({
    database: () => state.db!,
    paths: { userData: () => state.root, storage: () => state.root },
  });
  const target = targetOf({ host, keyPath });
  await writeRemoteFile(target, `${testRoot}/a b.txt`, Buffer.from('hello\n'));
  await writeRemoteFile(target, `${testRoot}/sub/nested.md`, Buffer.from('nested\n'));
}, 120_000);
afterAll(() => {
  state.db?.close();
  rmSync(state.root, { force: true, recursive: true });
});

describe('远程项目主进程链路（真机）', () => {
  let connectionId = '';

  it('保存连接并自检', async () => {
    const saved = saveRemote({ label: '测试主机', host, keyPath });
    connectionId = saved.id;
    expect(listRemotes().map((item) => item.host)).toEqual([host]);

    const probe = await probeConnection({ host, keyPath });
    expect(probe.ok).toBe(true);
    expect(probe.message).toMatch(/Linux|Darwin/);
  }, 60_000);

  it('连接时带回主目录，浏览从主目录起，能进能退', async () => {
    const prepared = await prepareRemote({ host, keyPath });
    expect(prepared.ok).toBe(true);
    expect(prepared.home).toMatch(/^\//);
    const home = await browseRemote({ host, keyPath }, prepared.home!);
    expect(home.path).toBe(prepared.home);
    expect(home.directories.every((entry) => entry.path.startsWith(home.path))).toBe(true);
    if (home.directories.length) {
      const child = await browseRemote({ host, keyPath }, home.directories[0]!.path);
      expect(parentOf(child.path)).toBe(home.path);
    }
  }, 180_000);

  it('浏览到不存在的目录给出可读错误', async () => {
    await expect(browseRemote({ host, keyPath }, '/no/such/dir-9f3')).rejects.toThrow(/不是目录/);
  }, 60_000);

  it('登记远端项目、列一层目录、生成 @ 候选索引', async () => {
    const project = await importRemoteProject(connectionId, testRoot, '接口测试');
    expect(project).toMatchObject({
      kind: 'project',
      name: '接口测试',
      path: testRoot,
    });
    expect(projectLocation(project.id)).toEqual({
      kind: 'remote',
      remoteId: connectionId,
      path: testRoot,
    });

    const entries = await listRemoteDirectory(targetOf({ host, keyPath }), testRoot);
    expect(entries.some((entry) => entry.name === 'sub' && entry.directory)).toBe(true);
    expect(entries.some((entry) => entry.name === 'a b.txt' && !entry.directory)).toBe(true);

    const note = remoteNodeId(project.id, `${testRoot}/sub/nested.md`);
    await expect(workspaceModule.ipc!.call('read', note)).resolves.toMatchObject({
      format: 'markdown',
      text: 'nested\n',
    });
    const outside = remoteNodeId(project.id, `${testRoot}/../outside.md`);
    expect(() => workspaceModule.ipc!.call('read', outside)).toThrow(/项目目录/);

    const { files } = await helperSession({ host, keyPath }).findFiles(testRoot, '', 1000);
    expect(files).toContain('a b.txt');
    expect(files).toContain('sub/nested.md');
    expect(files.every((file) => !file.startsWith('/'))).toBe(true);
  }, 90_000);

  it('同一台远端主机上复制文件夹与重名文件，不覆盖原件', async () => {
    const project = await importRemoteProject(connectionId, testRoot);
    const dir = `${testRoot}/copy-${crypto.randomUUID()}`;
    const target = targetOf({ host, keyPath });
    const node = (path: string) => remoteNodeId(project.id, `${dir}/${path}`);
    const ipc = workspaceModule.ipc!;
    try {
      await writeRemoteFile(target, `${dir}/a b/it's.md`, Buffer.from('原件'));
      await ipc.call('copyEntry', { id: node('a b'), parentId: remoteNodeId(project.id, dir) });
      await ipc.call('copyEntry', { id: node("a b/it's.md"), parentId: node('a b (2)') });
      for (const file of ["a b/it's.md", "a b (2)/it's.md", "a b (2)/it's (2).md"])
        await expect(ipc.call('read', node(file))).resolves.toMatchObject({ text: '原件' });
      await ipc.call('remove', node('a b (2)'));
      await expect(ipc.call('read', node("a b/it's.md"))).resolves.toMatchObject({ text: '原件' });
    } finally {
      await helperSession(target).remove(testRoot, dir);
    }
  }, 90_000);

  it('同一目录重复登记返回同一个项目', async () => {
    const again = await importRemoteProject(connectionId, testRoot);
    expect(again.path).toBe(testRoot);
    const count = state
      .db!.prepare("SELECT count(*) AS n FROM workspace_entries WHERE kind='project'")
      .get();
    expect(count).toEqual({ n: 1 });
  }, 60_000);

  it('删除连接时名下项目一并移除', async () => {
    await removeRemote(connectionId);
    expect(listRemotes()).toEqual([]);
    expect(
      state.db!.prepare("SELECT count(*) AS n FROM workspace_entries WHERE kind='project'").get(),
    ).toEqual({ n: 0 });
  });

  it('按文件名或路径查找未展开的文件，并标记结果上限', async () => {
    const connection = saveRemote({ label: '文件查找测试', host, keyPath });
    const project = await importRemoteProject(connection.id, testRoot);
    expect(await searchRemote(project.id, 'NESTED')).toEqual({
      files: ['sub/nested.md'],
      truncated: false,
    });
    expect(await searchRemote(project.id, 'sub')).toEqual({
      files: ['sub/nested.md'],
      truncated: false,
    });
    expect(await searchRemote(project.id, 'sub/nest')).toEqual({
      files: ['sub/nested.md'],
      truncated: false,
    });
    const helper = helperSession({ host, keyPath });
    const created = await helper.exec(
      'mkdir -p matches; for i in $(seq 1 202); do printf x > "matches/find-me-$i.txt"; done',
      { cwd: testRoot },
    );
    expect(created.code).toBe(0);
    try {
      const found = await searchRemote(project.id, 'find-me-');
      expect(found.files).toHaveLength(200);
      expect(found.truncated).toBe(true);
    } finally {
      await helper.exec('rm -rf matches', { cwd: testRoot });
      await removeRemote(connection.id);
    }
  });

  it('@ 在超过 3000 个文件的项目中按关键词搜索，并发现后续新增文件', async () => {
    const helper = helperSession({ host, keyPath });
    const connection = saveRemote({ label: '引用查找测试', host, keyPath });
    const project = await importRemoteProject(connection.id, testRoot);
    const result = await helper.exec(
      'mkdir -p reference-search; for i in $(seq 1 3100); do printf x > "reference-search/file-$i.txt"; done',
      { cwd: testRoot },
    );
    expect(result.code).toBe(0);
    try {
      const preview = await remoteReferences(project.id, '');
      expect(preview.files).toHaveLength(200);
      expect(preview.truncated).toBe(true);
      expect((await remoteReferences(project.id, 'late-added')).files).toEqual([]);
      await writeRemoteFile(
        targetOf({ host, keyPath }),
        `${testRoot}/reference-search/late-added.md`,
        Buffer.from('new'),
      );
      expect((await remoteReferences(project.id, 'LATE-ADDED')).files).toEqual([
        {
          key: `${testRoot}/reference-search/late-added.md`,
          title: 'reference-search/late-added.md',
        },
      ]);
      expect(
        (await remoteReferences(project.id, 'reference-search/late-added.md')).files,
      ).toHaveLength(1);
      const expanded = await remoteReferences(project.id, 'reference-search/file-', true);
      expect(expanded.files).toHaveLength(3100);
      expect(expanded.truncated).toBe(false);
    } finally {
      await helper.exec('rm -rf reference-search', { cwd: testRoot });
      await removeRemote(connection.id);
    }
  });
});
