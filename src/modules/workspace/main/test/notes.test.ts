import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const state = vi.hoisted(() => ({
  root: '',
  execFile: vi.fn(),
  handle: vi.fn<(scheme: string, callback: (request: Request) => Promise<Response>) => void>(),
}));
vi.mock('node:child_process', () => ({ execFile: state.execFile }));
vi.mock('electron', () => ({ protocol: { handle: state.handle } }));

import {
  createWorkspaceEntry,
  copyWorkspaceEntry,
  importWorkspaceFiles,
  linkProjectFolder,
  readWorkspaceEntry,
  removeWorkspaceEntry,
  resolveWorkspaceAsset,
  saveNoteImage,
  saveWorkspaceNote,
  updateWorkspaceEntry,
  getWorkspaceState,
  entry,
} from '../api';
import { coreSchema } from '../../../../core/data/schema';
import {
  TEXT_FILE_MAX_BYTES,
  TEXT_HIGHLIGHT_MAX_LENGTH,
  TEXT_LARGE_FILE_LINES,
} from '../../../../core/protocol/files';
import { noteAssetUrl } from '../../contract';
import { workspaceModule } from '../../index';
import { registerPreviewProtocol } from '../preview';
import { remotesModule } from '../../../remotes';
import { workspaceSchema } from '../../data/schema';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import {
  getLocalWorkspaceState,
  listLocalDirectory,
  localEntryAncestors,
  searchLocalWorkspace,
} from '../local-tree';

const PNG: Uint8Array = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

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
  return db;
}

function insertFileEntry(db: Database.Database, path: string, kind: 'file') {
  const id = crypto.randomUUID();
  db.prepare(
    'INSERT INTO workspace_entries (id, parent_id, name, kind, local_path, remote_id, updated_at) VALUES (?, NULL, ?, ?, ?, NULL, ?)',
  ).run(id, path.split(/[\\/]/).pop()!, kind, path, new Date().toISOString());
  return id;
}

const workspaceRoot = () => join(state.root, 'Dela', 'workspace');
const localPathOf = (id: string) => entry(id).path!;

let db: Database.Database;

beforeEach(() => {
  state.execFile.mockImplementation((_command, _args, _options, callback) => {
    callback(new Error('not a repository'), '', '');
    return { stdin: { on() {}, end() {} } };
  });
  state.root = mkdtempSync(join(tmpdir(), 'dela-notes-'));
  provideTestHostPorts({
    paths: {
      documents: () => state.root,
      storage: () => join(state.root, 'Dela'),
    },
    database: () => db,
  });
  db = createDb();
});

afterEach(() => {
  rmSync(state.root, { recursive: true, force: true });
});

describe('磁盘工作区', () => {
  it('移动目标列表包含登记在工作区以外的本地项目', async () => {
    const path = join(state.root, 'external');
    mkdirSync(path);
    const project = linkProjectFolder(path);
    expect(await listLocalDirectory(null)).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: project.id, path })]),
    );
  });
  it('删除普通目录前拒绝其中仍登记为项目的子目录', async () => {
    const folder = await createWorkspaceEntry({ parentId: null, name: 'parent', kind: 'folder' });
    const child = join(folder.path!, 'project');
    mkdirSync(child);
    linkProjectFolder(child);
    await expect(removeWorkspaceEntry(folder.id)).rejects.toThrow('已登记项目');
    expect(existsSync(child)).toBe(true);
  });
  it('允许只修改大小写，但重名冲突保留两边的内容', async () => {
    const file = await createWorkspaceEntry({
      parentId: null,
      name: 'note.md',
      kind: 'file',
      text: 'source',
    });
    const renamed = await updateWorkspaceEntry(file.id, { name: 'NOTE.md' });
    expect(readdirSync(workspaceRoot())).toContain('NOTE.md');
    expect(readFileSync(renamed.id, 'utf8')).toBe('source');
    const other = await createWorkspaceEntry({
      parentId: null,
      name: 'other.md',
      kind: 'file',
      text: 'target',
    });
    await expect(updateWorkspaceEntry(renamed.id, { name: 'other.md' })).rejects.toThrow('已存在');
    expect(readFileSync(other.path!, 'utf8')).toBe('target');
    expect(readFileSync(renamed.id, 'utf8')).toBe('source');
  });
  it('移动笔记只移动选中的文件，保留正文和原目录中的图片', async () => {
    const source = await createWorkspaceEntry({ parentId: null, name: 'source', kind: 'folder' });
    const target = await createWorkspaceEntry({ parentId: null, name: 'target', kind: 'folder' });
    const text = '![image](images/a.png)\n';
    const note = await createWorkspaceEntry({
      parentId: source.id,
      name: 'note.md',
      kind: 'file',
      text,
    });
    mkdirSync(join(source.path!, 'images'));
    const image = join(source.path!, 'images', 'a.png');
    writeFileSync(image, PNG);

    await updateWorkspaceEntry(note.id, { parentId: target.id });

    expect(readdirSync(source.path!)).toEqual(['images']);
    expect(readFileSync(image)).toEqual(Buffer.from(PNG));
    expect(readdirSync(target.path!)).toEqual(['note.md']);
    expect(readFileSync(join(target.path!, 'note.md'), 'utf8')).toBe(text);
  });
  it('导入文件和文件夹时保留目录结构，并为同名文件夹另建副本', async () => {
    const source = join(state.root, '资料');
    mkdirSync(join(source, '空目录'), { recursive: true });
    mkdirSync(join(source, '子目录'));
    writeFileSync(join(source, '子目录', '内容.txt'), '内容');
    const loose = join(state.root, '单文件.txt');
    writeFileSync(loose, '原文件');

    const [folder, file] = await importWorkspaceFiles(null, [source, loose]);
    const [duplicate] = await importWorkspaceFiles(null, [source]);
    expect(folder?.kind).toBe('folder');
    expect(file?.kind).toBe('file');
    expect(duplicate?.name).toBe('资料 (2)');
    expect(readFileSync(join(workspaceRoot(), '资料', '子目录', '内容.txt'), 'utf8')).toBe('内容');
    expect(statSync(join(workspaceRoot(), '资料', '空目录')).isDirectory()).toBe(true);
    expect(readFileSync(join(workspaceRoot(), '单文件.txt'), 'utf8')).toBe('原文件');
  });

  it('批量读取 Git 忽略规则，保留反向规则与已跟踪文件，隐藏内部元数据', async () => {
    const git = await vi.importActual<typeof import('node:child_process')>('node:child_process');
    state.execFile.mockImplementation(git.execFile);
    const project = await createWorkspaceEntry({
      parentId: null,
      name: 'repo',
      kind: 'project',
    });
    const cwd = localPathOf(project.id);
    git.execFileSync('git', ['init', '--quiet', cwd]);
    writeFileSync(join(cwd, 'tracked.log'), 'tracked');
    git.execFileSync('git', ['add', 'tracked.log'], { cwd });
    writeFileSync(join(cwd, '.gitignore'), '*.log\n!keep.log\nbuild/\n');
    for (const name of ['ignored.log', 'keep.log', '.env', '.DS_Store', 'Thumbs.db'])
      writeFileSync(join(cwd, name), '');
    mkdirSync(join(cwd, 'build'));
    writeFileSync(join(cwd, 'build', 'output.txt'), '');
    const items = await listLocalDirectory(project.id);
    expect(items.find((item) => item.name === 'ignored.log')?.gitIgnored).toBe(true);
    expect(items.find((item) => item.name === 'build')?.gitIgnored).toBe(true);
    expect(items.find((item) => item.name === 'keep.log')?.gitIgnored).toBe(false);
    expect(items.find((item) => item.name === 'tracked.log')?.gitIgnored).toBe(false);
    expect(items.map((item) => item.name)).toEqual(expect.arrayContaining(['.env', '.gitignore']));
    expect(items.some((item) => ['.git', '.DS_Store', 'Thumbs.db'].includes(item.name))).toBe(
      false,
    );
    expect((await listLocalDirectory(join(cwd, 'build')))[0]?.gitIgnored).toBe(true);
    writeFileSync(join(cwd, '.gitignore'), '');
    expect(
      (await listLocalDirectory(project.id)).find((item) => item.name === 'ignored.log')
        ?.gitIgnored,
    ).toBe(false);
  });
  it('目录概览不扫描项目后代，逐层加载与独立搜索保留深层文件', async () => {
    const project = await createWorkspaceEntry({
      parentId: null,
      name: 'large',
      kind: 'project',
    });
    const deep = join(localPathOf(project.id), 'src', 'nested');
    mkdirSync(deep, { recursive: true });
    const file = join(deep, 'needle.ts');
    writeFileSync(file, 'export {};');
    const overview = await getLocalWorkspaceState();
    expect(overview.entries.some((item) => item.id === project.id)).toBe(true);
    expect(overview.entries.some((item) => item.path === deep || item.path === file)).toBe(false);
    const first = await listLocalDirectory(project.id);
    expect(first.map((item) => item.name)).toEqual(['src']);
    expect(first[0]?.parentId).toBe(project.id);
    const found = await searchLocalWorkspace(project.id, 'needle');
    expect(found.map((item) => item.path)).toEqual([
      localPathOf(project.id),
      join(localPathOf(project.id), 'src'),
      deep,
      file,
    ]);
    expect((await searchLocalWorkspace(project.id, '')).some((item) => item.path === file)).toBe(
      true,
    );
    const ancestors = await localEntryAncestors(file);
    expect(ancestors.map((item) => item.path)).toEqual([
      localPathOf(project.id),
      join(localPathOf(project.id), 'src'),
      deep,
      file,
    ]);
    expect(ancestors.map((item) => item.parentId)).toEqual([
      null,
      project.id,
      join(localPathOf(project.id), 'src'),
      deep,
    ]);
    const controller = new AbortController();
    controller.abort();
    expect(await searchLocalWorkspace(project.id, 'needle', controller.signal)).toEqual([]);
  });

  it('先在项目外原位打开带图笔记，主动导入和粘贴才创建独立副本', async () => {
    const downloads = join(state.root, '我的下载');
    mkdirSync(downloads);
    const note = join(downloads, '课堂.md');
    const image = join(downloads, '图 1.png');
    writeFileSync(image, PNG);
    writeFileSync(note, '![图](图%201.png)');
    const content = await readWorkspaceEntry(note);
    expect(resolveWorkspaceAsset(note, '图%201.png').path).toBe(image);
    saveWorkspaceNote(note, content.text + '\n补充', content.revision!);
    expect(readFileSync(note, 'utf8')).toContain('补充');
    expect(getWorkspaceState().entries).toEqual([]);
    const [imported] = await importWorkspaceFiles(null, [note]);
    await copyWorkspaceEntry(imported!.id, null);
    expect(readFileSync(join(workspaceRoot(), '课堂 (2).md'), 'utf8')).toContain('补充');
    writeFileSync(note, '只改原件');
    expect(readFileSync(imported!.path!, 'utf8')).not.toContain('只改原件');
  });

  it('外部创建的文件可发现、打开与保存，无需数据库条目或笔记身份', async () => {
    const project = await createWorkspaceEntry({
      parentId: null,
      name: '磁盘项目',
      kind: 'project',
    });
    const folder = join(localPathOf(project.id), 'shell-folder');
    mkdirSync(folder);
    const path = join(folder, 'shell.md');
    writeFileSync(path, '# shell');
    expect(getWorkspaceState().entries.find((item) => item.id === path)).toMatchObject({
      parentId: folder,
      kind: 'file',
    });
    const content = await readWorkspaceEntry(path);
    saveWorkspaceNote(path, '# edited', content.revision!);
    expect(readFileSync(path, 'utf8')).toBe('# edited');
    expect(db.prepare('SELECT count(*) AS n FROM workspace_entries').get()).toEqual({ n: 1 });
  });

  it('新建普通文件返回路径，重命名返回已有视图的路径映射', async () => {
    const note = await createWorkspaceEntry({
      parentId: null,
      name: '普通.md',
      kind: 'file',
      text: 'file',
    });
    expect(note.id).toBe(join(workspaceRoot(), '普通.md'));
    const result = await updateWorkspaceEntry(note.id, { name: '新名.md' });
    expect(result).toEqual({
      id: join(workspaceRoot(), '新名.md'),
      fromPath: note.id,
      toPath: join(workspaceRoot(), '新名.md'),
    });
    expect(existsSync(note.id)).toBe(false);
    expect(readFileSync(result.id, 'utf8')).toBe('file');
    expect(db.prepare('SELECT count(*) AS n FROM workspace_entries').get()).toEqual({ n: 0 });
  });
});

describe('按内容判定格式（无扩展名白名单）', () => {
  const write = (name: string, data: string | Uint8Array) => {
    const path = join(workspaceRoot(), name);
    mkdirSync(workspaceRoot(), { recursive: true });
    writeFileSync(path, data);
    return path;
  };

  it('点文件与无后缀文本可编辑；无后缀二进制与非 UTF-8 文本不当文本打开', async () => {
    expect(await readWorkspaceEntry(write('.env', 'KEY=1\n'))).toMatchObject({
      format: 'text',
      text: 'KEY=1\n',
    });
    expect(await readWorkspaceEntry(write('build', 'make all'))).toMatchObject({
      format: 'text',
    });
    const binary = await readWorkspaceEntry(write('core', Uint8Array.from([0x7f, 0x45, 0, 1])));
    expect(binary.format).toBe('binary');
    expect(binary.text).toBeUndefined();
    // GBK「中文」：不是合法 UTF-8，按 UTF-8 读进来再写回会把它写坏。
    const gbk = write('gbk.txt', Uint8Array.from([0xd6, 0xd0, 0xce, 0xc4]));
    expect((await readWorkspaceEntry(gbk)).format).toBe('binary');
    expect(() => saveWorkspaceNote(gbk, 'x', 'any')).toThrow('只有文本文件可以编辑');
  });

  it('超过语法高亮上限仍能完整打开、编辑和保存', async () => {
    const big = write('big.log', 'a'.repeat(TEXT_HIGHLIGHT_MAX_LENGTH + 1));
    const content = await readWorkspaceEntry(big);
    expect(content).toMatchObject({ format: 'text', large: true, disableHighlighting: true });
    expect(content.readOnly).toBeUndefined();
    expect(content.text).toHaveLength(TEXT_HIGHLIGHT_MAX_LENGTH + 1);
    const edited = content.text + '结尾';
    saveWorkspaceNote(big, edited, content.revision!);
    expect(readFileSync(big, 'utf8')).toBe(edited);
  });

  it('保存与另存为都接受恰好达到上限的 UTF-8 文本，多一个字节就拒绝写入', async () => {
    const text = '汉a'.repeat(TEXT_FILE_MAX_BYTES / 4);
    const copy = await createWorkspaceEntry({
      parentId: null,
      kind: 'file',
      name: '副本.txt',
      text,
    });
    expect(statSync(copy.id).size).toBe(TEXT_FILE_MAX_BYTES);
    const path = write('原文.txt', '原文');
    const before = await readWorkspaceEntry(path);
    const revision = saveWorkspaceNote(path, text, before.revision!);

    const tooLarge = text + '!';
    expect(() => saveWorkspaceNote(path, tooLarge, revision)).toThrow();
    expect(statSync(path).size).toBe(TEXT_FILE_MAX_BYTES);
    await expect(
      createWorkspaceEntry({ parentId: null, kind: 'file', name: '超限/副本.txt', text: tooLarge }),
    ).rejects.toThrow();
    expect(existsSync(join(workspaceRoot(), '超限'))).toBe(false);
  });

  it('行数超过大文件阈值时仍可编辑，只关闭语法高亮', async () => {
    const manyLines = write('lines.log', '\n'.repeat(TEXT_LARGE_FILE_LINES + 1));
    const content = await readWorkspaceEntry(manyLines);
    expect(content).toMatchObject({ format: 'text', large: true, disableHighlighting: true });
    expect(content.readOnly).toBeUndefined();
  });

  it('保存只写用户给的文本：CRLF 与 BOM 原样保留，原地覆写不换掉文件', async () => {
    const original = '﻿a\r\nb\r\n';
    const edited = '﻿a\r\nc\r\n';
    const path = write('win.txt', original);
    const link = join(state.root, 'hardlink.txt');
    linkSync(path, link);
    const before = await readWorkspaceEntry(path);
    expect(before.text).toBe(original);
    saveWorkspaceNote(path, edited, before.revision!);
    expect(readFileSync(path, 'utf8')).toBe(edited);
    // 硬链接仍指向同一份内容：说明是原地覆写，没有 rename 出一个新文件。
    expect(readFileSync(link, 'utf8')).toBe(edited);
    expect(statSync(path).ino).toBe(statSync(link).ino);
    expect(existsSync(`${path}.tmp`)).toBe(false);
  });
});

describe('移动中断后的恢复', () => {
  const pending = (from: string, to: string) =>
    db
      .prepare("INSERT OR REPLACE INTO workspace_settings VALUES ('workspace-pending-move', ?)")
      .run(
        JSON.stringify({
          from,
          to,
          id: to,
          name: '新位置',
          parentId: null,
          kind: 'folder',
        }),
      );
  const pendingMove = () =>
    db.prepare("SELECT value FROM workspace_settings WHERE key='workspace-pending-move'").get();

  it('磁盘已改名、数据库未提交：启动时补完移动并清除标记', async () => {
    const project = await createWorkspaceEntry({
      parentId: null,
      name: '项目',
      kind: 'project',
    });
    const from = join(localPathOf(project.id), '旧位置');
    const to = join(localPathOf(project.id), '新位置');
    mkdirSync(to);
    pending(from, to);
    expect(() => getWorkspaceState()).not.toThrow();
    expect(pendingMove()).toBeUndefined();
  });

  it('磁盘尚未改名：放弃标记，原目录保留', async () => {
    const project = await createWorkspaceEntry({
      parentId: null,
      name: '项目',
      kind: 'project',
    });
    const from = join(localPathOf(project.id), '旧位置');
    mkdirSync(from);
    pending(from, join(localPathOf(project.id), '新位置'));
    getWorkspaceState();
    expect(pendingMove()).toBeUndefined();
    expect(existsSync(from)).toBe(true);
  });

  it('两端都在或都不在：无法判断，拒绝继续修改文件', async () => {
    const project = await createWorkspaceEntry({
      parentId: null,
      name: '项目',
      kind: 'project',
    });
    const from = join(localPathOf(project.id), '旧位置');
    const to = join(localPathOf(project.id), '新位置');
    mkdirSync(from);
    mkdirSync(to);
    pending(from, to);
    expect(() => getWorkspaceState()).toThrow(/文件移动尚未恢复/);
  });
});

describe('createWorkspaceEntry', () => {
  it('文件名原样落盘，不补扩展名：无后缀与点文件都能新建', async () => {
    for (const name of ['log', '.env', 'Makefile', 'demo.cpp']) {
      const created = await createWorkspaceEntry({
        parentId: null,
        name,
        kind: 'file',
        text: 'x',
      });
      expect(created).toMatchObject({
        name,
        kind: 'file',
        id: join(workspaceRoot(), name),
      });
      expect(await readWorkspaceEntry(created.id)).toMatchObject({
        format: 'text',
        text: 'x',
      });
    }
    const note = await createWorkspaceEntry({
      parentId: null,
      name: '会议.md',
      kind: 'file',
      text: '# 内容',
    });
    expect((await readWorkspaceEntry(note.id)).format).toBe('markdown');
  });

  it('名称里的 / 与 \\ 是路径分隔符：逐级建文件夹，已有文件夹复用', async () => {
    const created = await createWorkspaceEntry({
      parentId: null,
      name: 'aaa/bbb.md',
      kind: 'file',
    });
    expect(created).toMatchObject({
      id: join(workspaceRoot(), 'aaa', 'bbb.md'),
      name: 'bbb.md',
      parentId: join(workspaceRoot(), 'aaa'),
    });
    await createWorkspaceEntry({ parentId: null, name: 'aaa\\ccc.md', kind: 'file' });
    expect(existsSync(join(workspaceRoot(), 'aaa', 'ccc.md'))).toBe(true);
    await createWorkspaceEntry({ parentId: null, name: 'x/y/z/', kind: 'folder' });
    expect(statSync(join(workspaceRoot(), 'x', 'y', 'z')).isDirectory()).toBe(true);
  });

  it('重名报错不改名；. 与 .. 段拒绝；中间段撞上文件时报错', async () => {
    await createWorkspaceEntry({ parentId: null, name: 'a.md', kind: 'file' });
    await expect(
      async () => await createWorkspaceEntry({ parentId: null, name: 'a.md', kind: 'file' }),
    ).rejects.toThrow('「a.md」已存在');
    expect(existsSync(join(workspaceRoot(), 'a (2).md'))).toBe(false);
    await expect(
      async () =>
        await createWorkspaceEntry({
          parentId: null,
          name: '../escape.md',
          kind: 'file',
        }),
    ).rejects.toThrow('路径段');
    await expect(
      async () => await createWorkspaceEntry({ parentId: null, name: 'p/./q', kind: 'folder' }),
    ).rejects.toThrow('路径段');
    expect(existsSync(join(state.root, 'Dela', 'escape.md'))).toBe(false);
    await expect(
      async () => await createWorkspaceEntry({ parentId: null, name: 'a.md/b', kind: 'file' }),
    ).rejects.toThrow('不是文件夹');
    for (const name of ['/absolute.md', 'C:\\absolute.md']) {
      await expect(
        async () => await createWorkspaceEntry({ parentId: null, name, kind: 'file' }),
      ).rejects.toThrow('相对于');
    }
  });

  it('source 引用行的 local_path 是容器目录去重键，不改变该目录的条目身份', async () => {
    const folder = await createWorkspaceEntry({
      parentId: null,
      name: '资料夹',
      kind: 'folder',
    });
    db.prepare(
      "INSERT INTO workspace_legacy_references (id, name, source_id, local_path, updated_at) VALUES (?, '实验要求','assignment:4', ?, ?)",
    ).run(crypto.randomUUID(), folder.id, new Date().toISOString());
    expect(entry(folder.id).kind).toBe('folder');
    // 同容器继续创建内容不受影响（source 行曾把容器误判成 source 而拒绝操作）。
    const note = await createWorkspaceEntry({
      parentId: folder.id,
      name: '笔记.md',
      kind: 'file',
      text: '',
    });
    expect(isAbsolute(note.id)).toBe(true);
  });
});

it('旧归档按普通目录展开，保留资料引用、项目会话与未完成的移动', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const directory = join(workspaceRoot(), '归档');
  mkdirSync(directory, { recursive: true });
  const file = join(directory, '笔记.md');
  writeFileSync(file, '原文');
  const insert = db.prepare(
    'INSERT INTO workspace_entries (id, name, kind, parent_id, local_path, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  insert.run(id, '归档', 'folder', null, directory, 'now');
  const source = crypto.randomUUID();
  insert.run(source, '课件', 'source', id, null, 'now');
  const project = await createWorkspaceEntry({ parentId: id, name: '课题', kind: 'project' });
  db.prepare(
    "INSERT INTO sessions (id, project_id, file, created_at, updated_at) VALUES ('s1', ?, 'f', 'now', 'now')",
  ).run(project.id);
  const moved = await createWorkspaceEntry({ parentId: null, name: '已移动', kind: 'project' });
  const destination = join(directory, moved.name);
  renameSync(moved.path!, destination);
  db.prepare("INSERT INTO workspace_settings VALUES ('workspace-pending-move', ?)").run(
    JSON.stringify({
      id: moved.id,
      from: moved.path,
      to: destination,
      name: moved.name,
      kind: moved.kind,
      parentId: id,
    }),
  );

  db.exec('ALTER TABLE workspace_entries ADD COLUMN source_id TEXT');
  db.prepare('UPDATE workspace_entries SET source_id=? WHERE id=?').run(
    'canvas-assignment:4',
    source,
  );
  workspaceSchema.migrations!['20261202-retire-file-archive']!(db);
  workspaceSchema.migrations!['20261202-retire-project-shortcuts']!(db);
  workspaceSchema.migrations!['20261202-retire-source-ids']!(db);
  expect(db.prepare("SELECT id FROM workspace_entries WHERE kind='source'").all()).toEqual([]);
  expect(
    db.prepare('SELECT local_path FROM workspace_legacy_references WHERE id=?').get(source),
  ).toEqual({ local_path: directory });
  const state = await getLocalWorkspaceState();
  expect(state.entries).toContainEqual(
    expect.objectContaining({ id: directory, kind: 'folder', parentId: null }),
  );
  const children = await listLocalDirectory(directory);
  for (const child of [project.id, moved.id, file])
    expect(children).toContainEqual(expect.objectContaining({ id: child, parentId: directory }));
  expect(readFileSync(file, 'utf8')).toBe('原文');
  expect(db.prepare("SELECT project_id FROM sessions WHERE id='s1'").pluck().get()).toBe(
    project.id,
  );
  expect(db.pragma('foreign_key_check')).toEqual([]);
});

describe('saveNoteImage / resolveWorkspaceAsset', () => {
  it('图片原样写入笔记同级目录，使用 image 名称并跳过已有序号', async () => {
    const note = await createWorkspaceEntry({
      parentId: null,
      name: '带图笔记.md',
      kind: 'file',
      text: '',
    });
    expect(saveNoteImage(note.id, '截图.png', PNG)).toBe('image.png');
    expect(saveNoteImage(note.id, '截图.png', PNG)).toBe('image-1.png');
    const resolved = resolveWorkspaceAsset(note.id, 'image.png');
    expect(resolved.mime).toBe('image/png');
    expect(existsSync(resolved.path)).toBe(true);
    expect(readFileSync(resolved.path)).toEqual(Buffer.from(PNG));
  });

  it('文档可以通过相对路径、绝对路径和 file URL 引用项目外图片，文件名只解码一次', () => {
    const project = join(state.root, '项目');
    mkdirSync(project);
    linkProjectFolder(project);
    const note = join(project, '笔记.md');
    const name = '图 #1 (a)%20.png';
    const path = join(state.root, name);
    writeFileSync(note, '');
    writeFileSync(path, PNG);
    for (const ref of [
      '../' + encodeURIComponent(name) + '?raw=true#preview',
      '..%5C' + encodeURIComponent(name),
      join(state.root, encodeURIComponent(name)),
      pathToFileURL(path).href,
    ]) {
      expect(resolveWorkspaceAsset(note, ref)).toEqual({ path, mime: 'image/png', remoteId: null });
    }
  });

  it('媒体文件同样可被引用，按扩展名给出播放用的 MIME', async () => {
    const note = await createWorkspaceEntry({
      parentId: null,
      name: '音频笔记.md',
      kind: 'file',
      text: '',
    });
    const dir = dirname(localPathOf(note.id));
    for (const [ref, mime] of [
      ['assets/a.m4a', 'audio/mp4'],
      ['assets/a.mp3', 'audio/mpeg'],
      ['assets/a.wav', 'audio/wav'],
      ['assets/a.ogg', 'audio/ogg'],
      ['assets/a.opus', 'audio/ogg'],
      ['assets/a.mp4', 'video/mp4'],
      ['assets/a.webm', 'video/webm'],
    ] as const)
      expect(resolveWorkspaceAsset(note.id, ref)).toEqual({
        path: join(dir, ref),
        mime,
        remoteId: null,
      });
  });

  it('拒绝文件共享地址、不支持的扩展名与非 Markdown 文件', async () => {
    const note = await createWorkspaceEntry({
      parentId: null,
      name: '笔记.md',
      kind: 'file',
      text: '',
    });
    expect(() => resolveWorkspaceAsset(note.id, 'file://server/share/a.png')).toThrow(
      '不支持文件共享地址',
    );
    expect(() => resolveWorkspaceAsset(note.id, '%5C%5Cserver/share/a.png')).toThrow(
      '文件路径无效',
    );
    expect(() => resolveWorkspaceAsset(note.id, 'assets/notes.txt')).toThrow('不支持的文件格式');
    expect(() => saveNoteImage(note.id, 'a.exe', PNG)).toThrow('不支持的图片格式');

    const sourceDir = join(state.root, '来源');
    mkdirSync(sourceDir);
    writeFileSync(join(sourceDir, '外部.png'), PNG);
    const importedId = insertFileEntry(db, join(sourceDir, '外部.png'), 'file');
    expect(() => saveNoteImage(importedId, 'a.png', PNG)).toThrow('只有 Markdown 文件可以插入图片');
    expect(() => resolveWorkspaceAsset(importedId, '外部.png')).toThrow(
      '只有 Markdown 文件可以引用资源',
    );
  });
});

describe('本地资源协议', () => {
  it('媒体按 Range 回传并带播放用的 MIME，笔记资源仍不走缓存', async () => {
    const note = await createWorkspaceEntry({
      parentId: null,
      name: '媒体笔记.md',
      kind: 'file',
      text: '',
    });
    const media = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    writeFileSync(join(dirname(localPathOf(note.id)), '音频.m4a'), media);
    state.handle.mockClear();
    registerPreviewProtocol();
    const handle = state.handle.mock.calls[0]![1];

    const full = await handle(new Request(noteAssetUrl(note.id, '音频.m4a')!));
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('audio/mp4');
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(full.headers.get('cache-control')).toBe('no-cache');
    expect(new Uint8Array(await full.arrayBuffer())).toEqual(media);

    const part = await handle(
      new Request(noteAssetUrl(note.id, '音频.m4a')!, { headers: { range: 'bytes=2-3' } }),
    );
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 2-3/8');
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(Uint8Array.from([3, 4]));
  });
});

describe('saveWorkspaceNote 外部冲突', () => {
  it('从登记条目和绝对路径同时保存同一版本时，只有一份草稿可以完整写入', async () => {
    const path = join(state.root, '课程笔记.md');
    writeFileSync(path, '原文');
    const storedId = insertFileEntry(db, path, 'file');
    const { revision } = await readWorkspaceEntry(storedId);
    const drafts = [
      { id: storedId, text: 'A'.repeat(1024 * 1024) },
      { id: path, text: 'B'.repeat(512 * 1024) },
    ];
    const results = await Promise.allSettled(
      drafts.map(async (draft) => workspaceModule.ipc!.call('saveNote', { ...draft, revision })),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const winner = results.findIndex((result) => result.status === 'fulfilled');
    expect(readFileSync(path, 'utf8')).toBe(drafts[winner]!.text);
  });

  it('3 MB 草稿发生保存冲突后可完整另存，原文件保留外部修改', async () => {
    const draft = 'a'.repeat(3 * 1024 * 1024);
    const note = await createWorkspaceEntry({
      parentId: null,
      name: '笔记.md',
      kind: 'file',
      text: draft,
    });
    const before = await readWorkspaceEntry(note.id);
    writeFileSync(note.id, '外部修改');
    const edited = draft + '我的修改';
    expect(() => saveWorkspaceNote(note.id, edited, before.revision!)).toThrow('外部修改');
    const copy = await createWorkspaceEntry({
      parentId: null,
      name: '另存.md',
      kind: 'file',
      text: edited,
    });
    expect(readFileSync(copy.id, 'utf8')).toBe(edited);
    expect(readFileSync(note.id, 'utf8')).toBe('外部修改');
  });

  it('revision 与磁盘不一致时拒绝保存且不改文件；一致时写入并返回新 revision', async () => {
    const note = await createWorkspaceEntry({
      parentId: null,
      name: '冲突笔记.md',
      kind: 'file',
      text: 'v1',
    });
    const before = await readWorkspaceEntry(note.id);

    expect(() => saveWorkspaceNote(note.id, '被覆盖的内容', 'stale')).toThrow('外部修改');
    expect(readFileSync(localPathOf(note.id), 'utf8')).toBe('v1');

    const next = saveWorkspaceNote(note.id, 'v2', before.revision!);
    expect(readFileSync(localPathOf(note.id), 'utf8')).toBe('v2');
    expect(next).not.toBe(before.revision);
  });
});

describe('folder↔project 转换', () => {
  it('升格生成条目 UUID 并记录项目目录；转换伴随重命名时项目目录跟随移动，降格回到路径身份、名下会话转为随聊', async () => {
    const folder = await createWorkspaceEntry({
      parentId: null,
      name: '课题',
      kind: 'folder',
    });
    expect(isAbsolute(folder.id)).toBe(true);
    const promoted = await updateWorkspaceEntry(folder.id, { kind: 'project' });
    expect(promoted.id).not.toBe(folder.id);
    expect(
      db.prepare('SELECT local_path AS path FROM workspace_entries WHERE id=?').get(promoted.id),
    ).toEqual({ path: folder.id });
    expect(entry(folder.id)).toMatchObject({
      id: promoted.id,
      kind: 'project',
    });

    await updateWorkspaceEntry(promoted.id, { name: '毕业设计' });
    expect(existsSync(join(workspaceRoot(), '毕业设计'))).toBe(true);
    expect(
      db.prepare('SELECT local_path AS path FROM workspace_entries WHERE id=?').get(promoted.id),
    ).toEqual({ path: join(workspaceRoot(), '毕业设计') });

    db.prepare(
      "INSERT INTO sessions (id, project_id, file, created_at, updated_at) VALUES ('s1', ?, 'f', 'now', 'now')",
    ).run(promoted.id);
    const demoted = await updateWorkspaceEntry(promoted.id, {
      name: '归档课题',
      kind: 'folder',
    });
    expect(db.prepare("SELECT project_id FROM sessions WHERE id='s1'").pluck().get()).toBeNull();
    expect(existsSync(join(workspaceRoot(), '归档课题'))).toBe(true);
    expect(isAbsolute(demoted.id)).toBe(true);
    expect(demoted.id).toBe(join(workspaceRoot(), '归档课题'));
    expect(
      db.prepare('SELECT 1 FROM workspace_entries WHERE id=?').get(promoted.id),
    ).toBeUndefined();
    expect(entry(demoted.id).kind).toBe('folder');
  });

  it('移除项目删除条目行与名下会话，目录保留', async () => {
    const directory = join(state.root, '课题目录');
    mkdirSync(directory);
    const project = linkProjectFolder(directory);
    const iso = '2026-09-29T00:00:00.000Z';
    for (const archived of [0, 1])
      db.prepare(
        'INSERT INTO sessions (id, project_id, file, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(crypto.randomUUID(), project.id, '', archived, iso, iso);
    await expect(removeWorkspaceEntry(directory)).rejects.toThrow('单独移除项目');
    expect(db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 2 });
    await removeWorkspaceEntry(project.id);
    expect(db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({
      n: 0,
    });
    expect(db.prepare('SELECT count(*) AS n FROM workspace_entries').get()).toEqual({ n: 0 });
    expect(existsSync(directory)).toBe(true);
    // 重新导入同一目录得到全新身份，不接回历史。
    const reborn = linkProjectFolder(directory);
    expect(reborn.id).not.toBe(project.id);
    expect(db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({
      n: 0,
    });
  });

  it('移除带子项目的父项目被拒绝，子项目登记与会话保留', async () => {
    const parent = await createWorkspaceEntry({
      parentId: null,
      name: '课题',
      kind: 'project',
    });
    const child = await createWorkspaceEntry({
      parentId: parent.id,
      name: '子课题',
      kind: 'project',
    });
    db.prepare(
      'INSERT INTO sessions (id, project_id, file, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(crypto.randomUUID(), child.id, '', 'now', 'now');
    await expect(removeWorkspaceEntry(parent.id)).rejects.toThrow('子课题');
    expect(entry(child.id).kind).toBe('project');
    expect(db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({
      n: 1,
    });
  });

  it('降格带子项目的父项目被拒绝，子项目登记与会话保留', async () => {
    const parent = await createWorkspaceEntry({
      parentId: null,
      name: '课题',
      kind: 'project',
    });
    const child = await createWorkspaceEntry({
      parentId: parent.id,
      name: '子课题',
      kind: 'project',
    });
    db.prepare(
      'INSERT INTO sessions (id, project_id, file, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(crypto.randomUUID(), child.id, '', 'now', 'now');
    await expect(
      async () => await updateWorkspaceEntry(parent.id, { kind: 'folder' }),
    ).rejects.toThrow('子课题');
    expect(entry(child.id).kind).toBe('project');
    expect(db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({
      n: 1,
    });
  });
});

describe('导入已有文件夹作为项目', () => {
  const external = () => join(state.root, 'external', '我的代码');

  beforeEach(() => {
    mkdirSync(external(), { recursive: true });
    writeFileSync(join(external(), 'README.md'), '# 我的代码');
  });

  it('目录留在原处，登记为项目并连同子文件出现在工作区状态里', () => {
    const project = linkProjectFolder(external());
    expect(project).toMatchObject({
      name: '我的代码',
      kind: 'project',
      parentId: null,
      path: external(),
    });
    expect(isAbsolute(project.id)).toBe(false);
    expect(
      db.prepare('SELECT local_path AS path FROM workspace_entries WHERE id=?').get(project.id),
    ).toEqual({ path: external() });
    const entries = getWorkspaceState().entries;
    expect(entries.find((item) => item.id === project.id)).toMatchObject({
      kind: 'project',
    });
    expect(entries.find((item) => item.id === join(external(), 'README.md'))).toMatchObject({
      parentId: project.id,
      kind: 'file',
    });
    expect(getWorkspaceState(project.id).entries).toEqual(
      entries.filter((item) => item.parentId === project.id),
    );
    expect(getWorkspaceState(null).entries).toEqual(
      entries.filter((item) => item.parentId === null),
    );
  });

  it('拒绝文件、不存在的目录与工作区根目录本身', () => {
    expect(() => linkProjectFolder(join(external(), 'README.md'))).toThrow('请选择一个文件夹');
    expect(() => linkProjectFolder(join(state.root, 'missing'))).toThrow('请选择一个文件夹');
    mkdirSync(workspaceRoot(), { recursive: true });
    expect(() => linkProjectFolder(workspaceRoot())).toThrow('工作区目录');
  });
});

it('keeps a pending workspace move recorded under the old key', () => {
  db.prepare('INSERT INTO workspace_settings VALUES (?, ?)').run(
    'storage-move',
    '{"from":"a","to":"b"}',
  );
  workspaceSchema.migrations!['20261121-rename-pending-move']!(db);
  expect(
    db.prepare('SELECT value FROM workspace_settings WHERE key=?').get('workspace-pending-move'),
  ).toEqual({ value: '{"from":"a","to":"b"}' });
  expect(
    db.prepare('SELECT value FROM workspace_settings WHERE key=?').get('storage-move'),
  ).toBeUndefined();
});
