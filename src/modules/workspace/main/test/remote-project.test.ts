// 远程项目的本地边界：远端路径绝不能落到本地文件系统上。
// 用假传输层覆盖登记去重、共同文件操作和项目身份隔离。
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const state = vi.hoisted(() => ({
  root: '',
  db: null as Database.Database | null,
  locate: vi.fn(),
  handle: vi.fn<(scheme: string, callback: (request: Request) => Promise<Response>) => void>(),
  read: vi.fn(),
  watch: vi.fn(async () => ({ watching: 0 })),
  pick: vi.fn(),
  mkdir: vi.fn(),
  upload: vi.fn(),
  download: vi.fn(),
  stat: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
  writeFile: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { getPath: () => state.root },
  protocol: { handle: state.handle },
  dialog: { showOpenDialog: state.pick },
  shell: { openPath: vi.fn(), showItemInFolder: vi.fn() },
}));
vi.mock('@dela-agent/platform/remote/helper', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dela-agent/platform/remote/helper')>()),
  helperSession: () => ({
    mkdir: state.mkdir,
    uploadDirectory: state.upload,
    downloadDirectory: state.download,
    stat: state.stat,
    move: state.move,
    remove: state.remove,
    writeFile: state.writeFile,
  }),
}));
vi.mock('@dela-agent/platform/remote/operations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dela-agent/platform/remote/operations')>()),
  locateRemote: state.locate,
  readRemoteRange: state.read,
}));
vi.mock('@dela-agent/platform/remote/watch', () => ({
  syncRemoteWatch: vi.fn(),
  watchRemoteProject: state.watch,
  unwatchRemoteProject: vi.fn(),
}));

import { withinRemoteRoot, removeRemote, listRemotes } from '../../../remotes/main/api';
import {
  createWorkspaceEntry,
  importWorkspaceFiles,
  entry,
  getWorkspaceState,
  importRemoteProject,
  projectDirectory,
  resolveWorkspaceAsset,
  remoteProjectOf,
  removeWorkspaceEntry,
  updateWorkspaceEntry,
  workspaceProjects,
} from '../api';
import { coreSchema } from '@dela-agent/harness/schema';
import { provideTestHostPorts } from '@dela-agent/harness/testing';
import { remotesModule } from '../../../remotes';
import { workspaceSchema } from '../../data/schema';
import { downloadRemote, remotePathIn, watchRemote } from '../actions';
import { registerPreviewProtocol } from '../preview';
import { noteAssetUrl } from '../../contract';
import { remoteSessionKey } from '@dela-agent/platform/protocol/agent';
import { remoteAgent, remoteAgentCall } from '../remote-agent';
import { prepareRemoteHarness } from '@dela-agent/platform/remote/install';
vi.mock('@dela-agent/platform/remote/install', () => ({ prepareRemoteHarness: vi.fn() }));
import { onRemoteChange } from '@dela-agent/platform/remote/events';

const remoteId = '11111111-1111-4111-8111-111111111111';

function createDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  for (const table of [
    ...remotesModule.schema!.tables,
    ...workspaceSchema.tables,
    ...coreSchema.tables,
  ])
    db.exec(table);
  db.prepare('INSERT INTO remotes VALUES (?, ?, ?, ?, ?, ?)').run(
    remoteId,
    'gpu-box',
    'root@10.0.0.5',
    null,
    null,
    new Date().toISOString(),
  );
  return db;
}

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'dela-remote-'));
  state.db = createDb();
  provideTestHostPorts({
    database: () => state.db!,
    projects: workspaceProjects,
  });
  state.locate.mockReset();
  state.handle.mockClear();
  state.read.mockReset();
  state.watch.mockClear();
  state.mkdir.mockReset();
  state.stat.mockReset();
  state.move.mockReset();
  state.remove.mockReset();
  state.writeFile.mockReset();
  state.upload.mockReset();
  state.download.mockReset();
  state.locate.mockResolvedValue({
    path: '/root/proj',
    kind: 'directory',
    entries: [],
  });
});

describe('远端路径归属', () => {
  it('Markdown 图片按文档所在服务器解析，支持跨项目、绝对路径和 file URL', async () => {
    const project = await importRemoteProject(remoteId, '/root/proj');
    const id = project.id + ':/root/proj/docs/笔记.md';
    for (const [ref, path] of [
      ['img/a.png', '/root/proj/docs/img/a.png'],
      ['../图%201.png?raw#part', '/root/proj/图 1.png'],
      ['../../外部.png', '/root/外部.png'],
      ['/other/test.png', '/other/test.png'],
      ['file:///home/user/a.png', '/home/user/a.png'],
    ] as const) {
      expect(resolveWorkspaceAsset(id, ref)).toEqual({ path, mime: 'image/png', remoteId });
    }
    expect(() => resolveWorkspaceAsset(id, '/home/user/note.txt')).toThrow('不支持的图片格式');
  });
  it('读写前先折叠路径中的上级目录，拒绝越出项目根', () => {
    expect(remotePathIn('/root/proj', '/root/proj/docs/../note.md')).toBe('/root/proj/note.md');
    expect(() => remotePathIn('/root/proj', '/root/proj/../outside.md')).toThrow('项目目录');
  });
  it('跨项目图片只从所属远程连接取回，普通文件预览仍保持原范围', async () => {
    const project = await importRemoteProject(remoteId, '/root/proj');
    registerPreviewProtocol();
    const handle = state.handle.mock.calls[0]![1];
    state.stat.mockResolvedValue([{ exists: true, directory: false, size: 3 }]);
    state.read.mockResolvedValue(Buffer.from([1, 2, 3]));
    const id = project.id + ':/root/proj/note.md';
    const image = await handle(new Request(noteAssetUrl(id, '../图%201.png')!));
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(state.read).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'root@10.0.0.5' }),
      '/root/图 1.png',
      0,
      3,
    );
    const outside = 'dela-resource://remote/' + project.id + '?path=/root/other.pdf';
    expect((await handle(new Request(outside))).status).toBe(404);
    expect(state.read).toHaveBeenCalledTimes(1);
  });
  it('只有根目录之内才算项目内', () => {
    expect(withinRemoteRoot('/root/proj', '/root/proj')).toBe(true);
    expect(withinRemoteRoot('/root/proj', '/root/proj/src/a.ts')).toBe(true);
    expect(withinRemoteRoot('/root/proj', '/root/proj2/a.ts')).toBe(false);
    expect(withinRemoteRoot('/root/proj', '/root')).toBe(false);
    expect(withinRemoteRoot('/', '/etc/hosts')).toBe(true);
  });
});

it('统一导入入口按目标项目上传文件夹', async () => {
  const project = await importRemoteProject(remoteId, '/root/proj');
  const source = join(state.root, '资料');
  mkdirSync(join(source, '子目录'), { recursive: true });
  writeFileSync(join(source, '子目录', '内容.txt'), '内容');
  const files = new Set(['/root/proj']);
  state.stat.mockImplementation(async (paths: string[]) =>
    paths.map((path) => ({ path, exists: files.has(path), directory: files.has(path) })),
  );
  state.upload.mockImplementation(async (path: string) => files.add(path));
  await importWorkspaceFiles(project.id, [source]);
  expect(state.upload).toHaveBeenCalledWith('/root/proj/资料', source);
  await importWorkspaceFiles(project.id, [source]);
  expect(state.upload).toHaveBeenCalledWith('/root/proj/资料 (2)', source);
});

it('下载远端目录时选择本地父目录，保留目录名称', async () => {
  const project = await importRemoteProject(remoteId, '/root/proj');
  state.stat.mockResolvedValue([{ exists: true, directory: true }]);
  state.pick.mockResolvedValueOnce({ canceled: false, filePaths: [state.root] });
  const destination = join(state.root, '资料');
  await expect(downloadRemote(project.id, '/root/proj/资料')).resolves.toBe(destination);
  expect(state.download).toHaveBeenCalledWith('/root/proj/资料', destination);
  expect(state.pick).toHaveBeenLastCalledWith(
    expect.objectContaining({ properties: ['openDirectory', 'createDirectory'] }),
  );
});

describe('远程项目登记', () => {
  it('监视展开目录时包含根目录，空集合完整取消监视', async () => {
    const project = await importRemoteProject(remoteId, '/root/proj');
    await watchRemote(project.id, ['/root/proj/src']);
    expect(state.watch).toHaveBeenLastCalledWith(
      expect.objectContaining({
        projectId: project.id,
        paths: ['/root/proj', '/root/proj/src'],
      }),
    );
    await watchRemote(project.id, []);
    expect(state.watch).toHaveBeenLastCalledWith(
      expect.objectContaining({
        projectId: project.id,
        paths: [],
      }),
    );
  });
  it('登记后是项目条目，路径为远端 POSIX 路径', async () => {
    const created = await importRemoteProject(remoteId, '/root/proj/');
    expect(created).toMatchObject({
      kind: 'project',
      name: 'proj',
      path: '/root/proj',
      remoteId,
    });
  });

  it('同一远端目录只登记一次', async () => {
    const first = await importRemoteProject(remoteId, '/root/proj');
    const again = await importRemoteProject(remoteId, '/root/proj');
    expect(again.id).toBe(first.id);
  });

  it('远端不是目录时拒绝登记', async () => {
    state.locate.mockResolvedValue({
      path: '/root/x',
      kind: 'file',
      entries: null,
      directory: false,
    });
    await expect(importRemoteProject(remoteId, '/root/x')).rejects.toThrow('远端目录不存在');
  });
});

describe('远端使用统一文件管理入口', () => {
  let projectId: string;
  let files: Map<string, 'folder' | 'file'>;
  beforeEach(async () => {
    projectId = (await importRemoteProject(remoteId, '/root/proj')).id;
    files = new Map([['/root/proj', 'folder']]);
    state.stat.mockImplementation(async (paths: string[]) =>
      paths.map((path) => ({
        path,
        exists: files.has(path),
        directory: files.get(path) === 'folder',
      })),
    );
    state.mkdir.mockImplementation(async (path: string) => {
      if (files.has(path)) throw new Error('已存在');
      files.set(path, 'folder');
    });
    state.writeFile.mockImplementation(async (path: string) => files.set(path, 'file'));
  });
  it('按路径新建，复用目录，末尾斜杠创建文件夹，并通知刷新', async () => {
    const changed = vi.fn();
    const stop = onRemoteChange(changed);
    try {
      const created = await createWorkspaceEntry({
        parentId: projectId,
        name: 'www/ddd.md',
        kind: 'file',
      });
      expect(created).toMatchObject({
        id: `${projectId}:/root/proj/www/ddd.md`,
        parentId: `${projectId}:/root/proj/www`,
        name: 'ddd.md',
        remoteId,
      });
      await createWorkspaceEntry({ parentId: projectId, name: 'www\\deep\\eee.md', kind: 'file' });
      await expect(
        createWorkspaceEntry({ parentId: projectId, name: 'www/docs/api/', kind: 'file' }),
      ).resolves.toMatchObject({ kind: 'folder', name: 'api' });
      expect(files.get('/root/proj/www/deep/eee.md')).toBe('file');
      expect(changed).toHaveBeenCalledWith('/root/proj');
      expect(changed).toHaveBeenCalledWith('/root/proj/www');
      await expect(
        createWorkspaceEntry({ parentId: projectId, name: 'www/ddd.md', kind: 'file' }),
      ).rejects.toThrow('已存在');
      await expect(
        createWorkspaceEntry({ parentId: projectId, name: 'www/ddd.md/child', kind: 'file' }),
      ).rejects.toThrow('不是文件夹');
    } finally {
      stop();
    }
  });
  it.each(['../outside', 'new/../outside', 'new/./file', '/tmp/file', 'C:\\tmp\\file'])(
    '拒绝非法创建路径 %s',
    async (name) => {
      await expect(
        createWorkspaceEntry({ parentId: projectId, name, kind: 'file' }),
      ).rejects.toThrow();
      expect(state.mkdir).not.toHaveBeenCalled();
      expect(state.writeFile).not.toHaveBeenCalled();
    },
  );
  it('通过同一 update/remove 入口重命名、移动和删除，并返回带项目身份的路径映射', async () => {
    files.set('/root/proj/a.md', 'file');
    files.set('/root/proj/docs', 'folder');
    const source = `${projectId}:/root/proj/a.md`;
    state.move.mockImplementation(async (_root: string, from: string, to: string) => {
      files.set(to, files.get(from)!);
      files.delete(from);
    });
    const moved = await updateWorkspaceEntry(source, {
      name: 'b.md',
      parentId: `${projectId}:/root/proj/docs`,
    });
    expect(moved).toEqual({
      id: `${projectId}:/root/proj/docs/b.md`,
      fromPath: source,
      toPath: `${projectId}:/root/proj/docs/b.md`,
    });
    expect(state.move).toHaveBeenCalledWith(
      '/root/proj',
      '/root/proj/a.md',
      '/root/proj/docs/b.md',
    );
    await removeWorkspaceEntry(moved.id);
    expect(state.remove).toHaveBeenCalledWith('/root/proj', '/root/proj/docs/b.md');
  });
  it('拒绝重名、移入自身子目录、跨端移动和越界路径', async () => {
    files.set('/root/proj/a.md', 'file');
    files.set('/root/proj/b.md', 'file');
    files.set('/root/proj/docs', 'folder');
    files.set('/root/proj/docs/child', 'folder');
    await expect(
      updateWorkspaceEntry(`${projectId}:/root/proj/a.md`, { name: 'b.md' }),
    ).rejects.toThrow('已存在');
    await expect(
      updateWorkspaceEntry(`${projectId}:/root/proj/docs`, {
        parentId: `${projectId}:/root/proj/docs/child`,
      }),
    ).rejects.toThrow('子文件夹');
    await expect(
      updateWorkspaceEntry(`${projectId}:/root/proj/a.md`, { parentId: null }),
    ).rejects.toThrow('同一项目');
    await expect(removeWorkspaceEntry(`${projectId}:/root/proj/../outside`)).rejects.toThrow(
      '项目目录',
    );
    expect(state.move).not.toHaveBeenCalled();
    expect(state.remove).not.toHaveBeenCalled();
  });
  it('拒绝移动或删除包含其他已登记项目的远端目录', async () => {
    files.set('/root/proj/docs', 'folder');
    await importRemoteProject(remoteId, '/root/proj/docs/nested');
    const id = `${projectId}:/root/proj/docs`;
    await expect(updateWorkspaceEntry(id, { name: 'renamed' })).rejects.toThrow('已登记项目');
    await expect(removeWorkspaceEntry(id)).rejects.toThrow('已登记项目');
    expect(state.move).not.toHaveBeenCalled();
    expect(state.remove).not.toHaveBeenCalled();
  });
  it('裸路径不会被远端项目认领，更不会发出远端删除或移动请求', async () => {
    const path = '/root/proj/missing.md';
    expect(remoteProjectOf(path)).toBeNull();
    await expect(updateWorkspaceEntry(path, { name: 'other.md' })).rejects.toThrow();
    await expect(removeWorkspaceEntry(path)).rejects.toThrow();
    expect(state.move).not.toHaveBeenCalled();
    expect(state.remove).not.toHaveBeenCalled();
  });
});

describe('远程条目的本地入口', () => {
  it('projectDirectory 拒绝远程项目', async () => {
    const created = await importRemoteProject(remoteId, '/home/root/proj');
    expect(() => projectDirectory(created.id)).toThrow('远程项目没有本地目录');
  });

  it('带项目身份的远端条目不能作为本地磁盘路径读取', async () => {
    const project = await importRemoteProject(remoteId, '/root/proj');
    expect(() => entry(`${project.id}:/root/proj/src/a.ts`)).toThrow('内容不存在');
  });

  it('远程项目只能改登记的名字，不能移动；登记时可以自定义名字', async () => {
    const named = await importRemoteProject(remoteId, '/root/proj', '实验 A');
    expect(named.name).toBe('实验 A');
    await updateWorkspaceEntry(named.id, { name: '改名' });
    expect(entry(named.id).name).toBe('改名');
    expect(entry(named.id).path).toBe('/root/proj');
    const folder = await createWorkspaceEntry({
      name: '归类',
      kind: 'folder',
      parentId: null,
    });
    await expect(
      async () => await updateWorkspaceEntry(named.id, { parentId: folder.id }),
    ).rejects.toThrow('远程项目不能移动');
  });

  it('移除远程项目删除条目与会话，连接保留，重新导入得到新身份', async () => {
    const created = await importRemoteProject(remoteId, '/root/proj');
    state
      .db!.prepare(
        'INSERT INTO sessions (id, project_id, file, archived, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
      )
      .run(crypto.randomUUID(), created.id, '', 'now', 'now');
    await removeWorkspaceEntry(created.id);
    expect(getWorkspaceState().entries.some((item) => item.id === created.id)).toBe(false);
    expect(state.db!.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    const reborn = await importRemoteProject(remoteId, '/root/proj');
    expect(reborn.id).not.toBe(created.id);
  });

  it('删除连接时名下项目与会话一并移除', async () => {
    const created = await importRemoteProject(remoteId, '/root/proj');
    state
      .db!.prepare(
        'INSERT INTO sessions (id, project_id, file, archived, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
      )
      .run(crypto.randomUUID(), created.id, '', 'now', 'now');
    await removeRemote(remoteId);
    expect(listRemotes()).toEqual([]);
    expect(getWorkspaceState().entries.some((item) => item.id === created.id)).toBe(false);
    expect(state.db!.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });
});

describe('远端条目身份', () => {
  const secondRemoteId = '22222222-2222-4222-8222-222222222222';
  const nodePath = '/root/proj/src/a.ts';

  it('同路径的两台连接不会互相认领', async () => {
    state
      .db!.prepare('INSERT INTO remotes VALUES (?, ?, ?, ?, ?, ?)')
      .run(secondRemoteId, 'another', 'root@10.0.0.6', null, null, new Date().toISOString());
    const first = await importRemoteProject(remoteId, '/root/proj');
    const second = await importRemoteProject(secondRemoteId, '/root/proj');
    expect(second.id).not.toBe(first.id);
    expect(remoteProjectOf(`${first.id}:${nodePath}`)?.id).toBe(first.id);
    expect(remoteProjectOf(`${second.id}:${nodePath}`)?.id).toBe(second.id);
    // 裸远端路径同时落在两个项目里：不猜，直接说清。
    expect(remoteProjectOf(nodePath)).toBeNull();
    expect(() => remoteProjectOf(nodePath, true)).toThrow('同时属于多个项目');
  });
});

afterEach(() => rmSync(state.root, { force: true, recursive: true }));

it('远程项目只在确认后连接，普通会话、事件和引用都绑定该项目，断线不能回落到本机', async () => {
  const { id: projectId } = await importRemoteProject(remoteId, '/root/proj');
  const send = vi.fn();
  provideTestHostPorts({
    database: () => state.db!,
    projects: workspaceProjects,
    paths: { userData: () => state.root },
    broadcaster: { subscribe: vi.fn(), send },
  });
  const serverId = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const tagged = remoteSessionKey(projectId, sessionId);
  const chat = {
    sessionId,
    projectId: serverId,
    cwd: '/root/proj',
    configured: true,
    model: 'model',
    providerId: null,
    providerName: null,
    modelUnavailable: false,
    effortLevels: [],
    effort: null,
    messages: [],
    remote: { sequence: 1 },
  };
  const invoke = vi.fn(async () => chat);
  const ask = vi.fn(async () => chat);
  const close = vi.fn();
  const prepare = vi.mocked(prepareRemoteHarness);
  prepare.mockResolvedValue({
    client: { projectId: serverId, invoke, ask, close, configured: true },
    data: '/remote',
    reused: false,
  } as unknown as Awaited<ReturnType<typeof prepareRemoteHarness>>);
  expect(remoteAgentCall('create-session', { projectId: null })).toBeUndefined();
  expect(await remoteAgentCall('list-sessions', { projectId })).toEqual([]);
  await expect(remoteAgentCall('create-session', { projectId })).rejects.toThrow('请先连接');
  expect(prepare).not.toHaveBeenCalled();
  const [a, b] = await Promise.all([
    remoteAgent({ projectId, action: 'connect' }),
    remoteAgent({ projectId, action: 'connect' }),
  ]);
  expect(a.connectionId).toBe(b.connectionId);
  expect(prepare).toHaveBeenCalledTimes(1);
  const options = prepare.mock.calls[0]![0];
  const created = await remoteAgentCall('create-session', { projectId });
  expect(created).toMatchObject({
    sessionId: tagged,
    projectId,
    remote: { connectionId: a.connectionId },
  });
  expect(invoke).toHaveBeenCalledWith(
    'create-session',
    expect.objectContaining({ projectId: serverId }),
  );
  const input = {
    sessionId: tagged,
    requestId: crypto.randomUUID(),
    attachments: [],
    comments: [],
    text: '远端',
    context: ['/root/proj/notes.md'],
    sessions: [{ id: tagged, title: '同项目' }],
  };
  await expect(
    remoteAgentCall('ask', { ...input, context: ['/root/proj/../outside'] }),
  ).rejects.toThrow('项目目录');
  await expect(
    remoteAgentCall('ask', {
      ...input,
      sessions: [{ id: remoteSessionKey(crypto.randomUUID(), sessionId), title: '其他项目' }],
    }),
  ).rejects.toThrow('同一个项目');
  expect(ask).not.toHaveBeenCalled();
  await remoteAgentCall('ask', input);
  expect(ask).toHaveBeenCalledWith(
    sessionId,
    expect.objectContaining({ sessions: [{ id: sessionId, title: '同项目' }] }),
    input.requestId,
  );
  options.onEvent?.('agent:session-update', { sessionId, chat });
  expect(send).toHaveBeenCalledWith('agent:session-update', { sessionId: tagged, chat: created });
  options.onDisconnect?.();
  send.mockClear();
  options.onEvent?.('agent:session-update', { sessionId, chat });
  expect(send).not.toHaveBeenCalled();
  await expect(remoteAgentCall('open-session', { sessionId: tagged })).rejects.toThrow('请先连接');
  expect(close).toHaveBeenCalledOnce();
});
