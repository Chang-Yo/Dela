import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fsPromises from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { diffStatOf } from '../../protocol/diff';
import { remotePath } from '../../remote/operations';
import { provideTestHostPorts } from '../../test/host-mock';
import {
  beginTurnTracking,
  deleteTurnChanges,
  finishTurnTracking,
  listTurnChanges,
  readTurnChanges,
  readTurnFileChange,
  readUncommittedChanges,
  readUncommittedFileChange,
} from '../changes';
import { runPostToolUseHooks, runPreToolUseHooks, type HookFileOps } from '../hooks';

// 涉及多次 git 子进程，慢机器上放宽到 30s。
vi.setConfig({ testTimeout: 30_000 });

const profile = vi.hoisted(() => ({ path: '' }));
vi.mock('electron', () => ({ app: { getPath: () => profile.path } }));
vi.mock('node:fs/promises', { spy: true });

let root: string;
let cwd: string;
let sessionId: string;

beforeEach(async () => {
  root = await fsPromises.realpath(mkdtempSync(join(tmpdir(), 'dela-changes-')));
  cwd = join(root, 'project');
  profile.path = join(root, 'profile');
  provideTestHostPorts({ paths: { userData: () => profile.path } });
  mkdirSync(cwd);
  sessionId = randomUUID();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function git(...args: string[]) {
  return execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' });
}
function init() {
  git('init', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
}
function commit() {
  git('add', '.');
  git('-c', 'user.name=Dela Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'baseline');
}

async function simulateTool(
  turnId: string,
  toolName: 'write' | 'edit' | 'bash',
  input: Record<string, unknown>,
  action: () => void | Promise<void>,
  options: {
    isError?: boolean;
    sessionId?: string;
    rootSessionId?: string;
    rootTurnId?: string;
    kind?: 'main' | 'subagent';
    cwd?: string;
    isRemote?: boolean;
    mapToolPath?: (p: string) => string;
    remoteFiles?: HookFileOps;
  } = {},
) {
  const toolCallId = randomUUID();
  const base = {
    sessionId: options.sessionId ?? sessionId,
    turnId,
    rootSessionId: options.rootSessionId,
    rootTurnId: options.rootTurnId,
    kind: options.kind ?? 'main',
    cwd: options.cwd ?? cwd,
    isRemote: options.isRemote ?? false,
    toolName,
    toolCallId,
    input,
    mapToolPath: options.mapToolPath,
    remoteFiles: options.remoteFiles,
  };
  await runPreToolUseHooks(base);
  await action();
  await runPostToolUseHooks({
    ...base,
    content: [],
    details: undefined,
    isError: options.isError ?? false,
  });
}

it('路线 A 增量捕获 write/edit，多次编辑保留首尾基准，改回原文自动抵消且回复结束前不暴露', async () => {
  writeFileSync(join(cwd, 'a.txt'), 'line1\nline2\n');
  writeFileSync(join(cwd, 'revert.txt'), 'same\n');
  writeFileSync(join(cwd, 'user-untouched.txt'), 'old\n');
  const turn = randomUUID();
  beginTurnTracking({
    sessionId,
    turnId: turn,
    cwd,
    isRemote: false,
    startedAt: '2026-10-19T00:00:00.000Z',
  });

  // 并发手动修改未触达文件不应归因为本轮改动。
  writeFileSync(join(cwd, 'user-untouched.txt'), 'manual edit\n');

  // 同一文件连续改两次：保留首次 before 和末次 after。
  await simulateTool(turn, 'edit', { path: 'a.txt' }, () => {
    writeFileSync(join(cwd, 'a.txt'), 'line1\nmid\n');
  });
  await simulateTool(turn, 'edit', { path: 'a.txt' }, () => {
    writeFileSync(join(cwd, 'a.txt'), 'line1\nfinal\nadded\n');
  });
  // 新增文件 + 失败工具调用不误计。
  await simulateTool(turn, 'write', { path: 'new.txt', content: 'hello\n' }, () => {
    writeFileSync(join(cwd, 'new.txt'), 'hello\n');
  });
  await simulateTool(turn, 'write', { path: 'failed.txt', content: 'nope' }, () => {}, {
    isError: true,
  });
  // 改后再改回原文，自动从本轮移除。
  await simulateTool(turn, 'edit', { path: 'revert.txt' }, () => {
    writeFileSync(join(cwd, 'revert.txt'), 'temp\n');
  });
  await simulateTool(turn, 'edit', { path: 'revert.txt' }, () => {
    writeFileSync(join(cwd, 'revert.txt'), 'same\n');
  });
  // 执行 bash 不标 partial、不弹警告。
  await simulateTool(turn, 'bash', { command: 'echo ok' }, () => {});

  // 轮次结束前不落盘、不对外暴露未冻结记录。
  expect(await readTurnChanges(sessionId, turn, true)).toBeNull();

  await finishTurnTracking(sessionId, turn, 'completed');

  // 后续修改磁盘不影响冻结快照，且读列表只读 .meta.json 不解压 .json.gz。
  writeFileSync(join(cwd, 'a.txt'), 'later user change\n');
  rmSync(join(cwd, 'new.txt'));
  const readSpy = vi.mocked(fsPromises.readFile);
  readSpy.mockClear();
  const persisted = await readTurnChanges(sessionId, turn, true);
  expect(persisted).toMatchObject({
    state: 'complete',
    warnings: [],
    files: [
      { path: 'a.txt', status: 'modified', stat: { added: 2, deleted: 1 } },
      { path: 'new.txt', status: 'added', stat: { added: 1, deleted: 0 } },
    ],
  });
  expect(readSpy.mock.calls.every(([p]) => String(p).endsWith('.meta.json'))).toBe(true);

  const detail = await readTurnFileChange(sessionId, turn, 'a.txt');
  expect(detail.before).toBe('line1\nline2\n');
  expect(detail.after).toBe('line1\nfinal\nadded\n');
  expect(detail.patch).not.toContain('later user change');
  await expect(readTurnFileChange(sessionId, turn, '../outside')).rejects.toThrow('没有此文件');
});

it('子 Agent 写文件归并到父轮次，无改动轮次不写 .json.gz，删除会话清空全部记录', async () => {
  const parentTurn = randomUUID();
  beginTurnTracking({
    sessionId,
    turnId: parentTurn,
    cwd,
    isRemote: false,
    startedAt: '2026-10-19T00:00:00.000Z',
  });
  await simulateTool(
    randomUUID(),
    'write',
    { path: 'sub.txt', content: 'from child\n' },
    () => {
      writeFileSync(join(cwd, 'sub.txt'), 'from child\n');
    },
    {
      sessionId: randomUUID(),
      rootSessionId: sessionId,
      rootTurnId: parentTurn,
      kind: 'subagent',
    },
  );
  await finishTurnTracking(sessionId, parentTurn, 'completed');

  const emptyTurn = randomUUID();
  beginTurnTracking({
    sessionId,
    turnId: emptyTurn,
    cwd,
    isRemote: false,
    startedAt: '2026-10-19T00:01:00.000Z',
  });
  await finishTurnTracking(sessionId, emptyTurn, 'stopped');

  expect(existsSync(join(profile.path, 'chat-changes', sessionId, `${emptyTurn}.meta.json`))).toBe(
    true,
  );
  expect(existsSync(join(profile.path, 'chat-changes', sessionId, `${emptyTurn}.json.gz`))).toBe(
    false,
  );
  expect((await listTurnChanges(sessionId)).map((turn) => [turn.turnId, turn.runStatus])).toEqual([
    [emptyTurn, 'stopped'],
    [parentTurn, 'completed'],
  ]);
  expect((await readTurnFileChange(sessionId, parentTurn, 'sub.txt')).after).toBe('from child\n');

  await deleteTurnChanges(sessionId);
  expect(await listTurnChanges(sessionId)).toEqual([]);
  expect(await readTurnChanges(sessionId, parentTurn)).toBeNull();
});

it('远程会话通过路线 A 单文件钩子记录轮次变更与统计', async () => {
  const remoteStore = new Map<string, Buffer>([
    ['/remote/project/app.py', Buffer.from('print("v1")\n')],
  ]);
  const remoteFiles: HookFileOps = {
    async stat(path) {
      const content = remoteStore.get(path);
      return content
        ? { exists: true, directory: false, size: content.length, modifiedAt: 1 }
        : { exists: false, directory: false, size: 0, modifiedAt: 0 };
    },
    async readFile(path) {
      const content = remoteStore.get(path);
      if (!content) throw new Error('ENOENT');
      return content;
    },
  };
  const turn = randomUUID();
  beginTurnTracking({
    sessionId,
    turnId: turn,
    cwd: '/remote/project',
    isRemote: true,
    startedAt: '2026-10-19T00:00:00.000Z',
  });
  await simulateTool(
    turn,
    'edit',
    { path: 'app.py' },
    () => {
      remoteStore.set('/remote/project/app.py', Buffer.from('print("v2")\nprint("ok")\n'));
    },
    { cwd: '/remote/project', isRemote: true, mapToolPath: remotePath, remoteFiles },
  );
  await simulateTool(
    turn,
    'write',
    { path: 'notes.md', content: '# remote\n' },
    () => {
      remoteStore.set('/remote/project/notes.md', Buffer.from('# remote\n'));
    },
    { cwd: '/remote/project', isRemote: true, mapToolPath: remotePath, remoteFiles },
  );
  await finishTurnTracking(sessionId, turn, 'completed');

  const summary = await readTurnChanges(sessionId, turn, true);
  expect(summary).toMatchObject({
    state: 'complete',
    files: [
      { path: 'app.py', status: 'modified', stat: { added: 2, deleted: 1 } },
      { path: 'notes.md', status: 'added', stat: { added: 1, deleted: 0 } },
    ],
  });
  expect(await readTurnFileChange(sessionId, turn, 'app.py')).toMatchObject({
    before: 'print("v1")\n',
    after: 'print("v2")\nprint("ok")\n',
  });
});

it('Git 未提交列表用 numstat -M 统计增删行与重命名，不读取已跟踪文件正文', async () => {
  init();
  for (const name of ['staged.txt', 'working.txt', 'deleted.txt'])
    writeFileSync(join(cwd, name), 'HEAD\n');
  writeFileSync(join(cwd, 'rename-src.txt'), 'alpha\nbeta\ngamma\ndelta\n');
  writeFileSync(join(cwd, '.gitignore'), 'ignored.txt\n');
  commit();

  writeFileSync(join(cwd, 'staged.txt'), 'INDEX\n');
  git('add', 'staged.txt');
  writeFileSync(join(cwd, 'staged.txt'), 'WORKTREE\nextra\n');
  writeFileSync(join(cwd, 'working.txt'), 'working\n');
  rmSync(join(cwd, 'deleted.txt'));
  git('mv', 'rename-src.txt', 'rename-dst.txt');
  writeFileSync(join(cwd, 'rename-dst.txt'), 'alpha\nbeta\ngamma\nchanged\n');
  writeFileSync(join(cwd, '新文件.txt'), 'new1\nnew2\n');
  writeFileSync(join(cwd, 'ignored.txt'), 'ignored\n');

  const statusBefore = git('status', '--porcelain=v1');
  const readSpy = vi.mocked(fsPromises.readFile);
  readSpy.mockClear();

  const changes = await readUncommittedChanges(cwd);
  expect(changes).toMatchObject({ available: true, reason: null });
  expect(changes.files).toEqual([
    expect.objectContaining({
      path: 'deleted.txt',
      status: 'deleted',
      stat: { added: 0, deleted: 1 },
    }),
    expect.objectContaining({
      path: 'rename-dst.txt',
      oldPath: 'rename-src.txt',
      status: 'renamed',
      stat: { added: 1, deleted: 1 },
    }),
    expect.objectContaining({
      path: 'staged.txt',
      status: 'modified',
      stat: { added: 2, deleted: 1 },
    }),
    expect.objectContaining({
      path: 'working.txt',
      status: 'modified',
      stat: { added: 1, deleted: 1 },
    }),
    expect.objectContaining({
      path: '新文件.txt',
      status: 'added',
      stat: { added: 2, deleted: 0 },
    }),
  ]);
  // 列表阶段只读未跟踪文件，不读已跟踪修改文件。
  const readPaths = readSpy.mock.calls.map(([p]) => String(p));
  expect(readPaths.some((p) => p.endsWith('working.txt') || p.endsWith('staged.txt'))).toBe(false);

  expect(await readUncommittedFileChange(cwd, 'staged.txt')).toMatchObject({
    before: 'HEAD\n',
    after: 'WORKTREE\nextra\n',
  });
  expect(await readUncommittedFileChange(cwd, 'deleted.txt')).toMatchObject({
    status: 'deleted',
    before: 'HEAD\n',
    after: null,
  });
  expect(await readUncommittedFileChange(cwd, 'rename-dst.txt', 'rename-src.txt')).toMatchObject({
    status: 'renamed',
    oldPath: 'rename-src.txt',
    path: 'rename-dst.txt',
    stat: { added: 1, deleted: 1 },
  });
  expect(git('status', '--porcelain=v1')).toBe(statusBefore);
  expect(git('show', ':staged.txt')).toBe('INDEX\n');
});

it('仓库子目录只返回会话目录中的变更', async () => {
  init();
  mkdirSync(join(cwd, 'sub'));
  writeFileSync(join(cwd, 'outside.txt'), 'outside');
  writeFileSync(join(cwd, 'sub', 'a.txt'), 'A');
  commit();
  writeFileSync(join(cwd, 'outside.txt'), 'changed');
  writeFileSync(join(cwd, 'sub', 'a.txt'), 'B');
  const sub = join(cwd, 'sub');
  expect((await readUncommittedChanges(sub)).files.map((file) => file.path)).toEqual(['a.txt']);
  expect(await readUncommittedFileChange(sub, 'a.txt')).toMatchObject({ before: 'A', after: 'B' });
});

it('单文件详情只读取目标文件，路径中的通配字符按字面匹配', async () => {
  init();
  for (const name of ['[a].txt', 'a.txt']) writeFileSync(join(cwd, name), 'HEAD');
  commit();
  for (const name of ['[a].txt', 'a.txt']) writeFileSync(join(cwd, name), 'changed');
  const read = vi.mocked(fsPromises.readFile);
  read.mockClear();
  expect(await readUncommittedFileChange(cwd, '[a].txt')).toMatchObject({
    path: '[a].txt',
    before: 'HEAD',
    after: 'changed',
  });
  const actualPaths = await Promise.all(
    read.mock.calls.map(([path]) => fsPromises.realpath(String(path))),
  );
  expect(actualPaths).toEqual([await fsPromises.realpath(join(cwd, '[a].txt'))]);
  await expect(readUncommittedFileChange(cwd, '../outside.txt')).rejects.toThrow('工作目录');
  await expect(readUncommittedFileChange(cwd, 'missing.txt')).rejects.toThrow('没有未提交改动');
});

it.each(['autocrlf', 'attributes'])('工作区 diff 遵循 Git 换行转换：%s', async (mode) => {
  init();
  if (mode === 'autocrlf') git('config', 'core.autocrlf', 'true');
  else writeFileSync(join(cwd, '.gitattributes'), '*.txt text eol=crlf\n');
  writeFileSync(join(cwd, 'a.txt'), 'one\ntwo\nthree\n');
  commit();
  writeFileSync(join(cwd, 'a.txt'), 'one\r\nchanged\r\nthree\r\n');
  const status = git('status', '--porcelain=v1');
  const result = await readUncommittedFileChange(cwd, 'a.txt');
  expect(diffStatOf(result.patch)).toEqual({ added: 1, deleted: 1 });
  expect(result.after).toContain('\r\n');
  expect(git('status', '--porcelain=v1')).toBe(status);
});

it('本地工具混用路径写入和编辑同一文件时，只记录一次并保留最后内容', async () => {
  const turnId = randomUUID();
  beginTurnTracking({
    sessionId,
    turnId,
    cwd,
    isRemote: false,
    startedAt: '2026-10-19T00:00:00.000Z',
  });
  const name = '笔记 1.md';
  const target = join(cwd, name);
  const shellPath = target.replaceAll('\\', '/').replace(/^([a-z]):/i, '/$1');
  const editPath = process.platform === 'win32' ? `/mnt${shellPath}` : pathToFileURL(target).href;

  await simulateTool(turnId, 'write', { path: shellPath, content: 'first' }, () => {
    writeFileSync(target, 'first');
  });
  await simulateTool(turnId, 'edit', { path: editPath }, () => {
    writeFileSync(target, 'final');
  });
  await simulateTool(turnId, 'write', { path: '@extra.txt', content: 'extra' }, () => {
    writeFileSync(join(cwd, 'extra.txt'), 'extra');
  });
  await finishTurnTracking(sessionId, turnId, 'completed');

  const summary = await readTurnChanges(sessionId, turnId);
  expect(summary?.files.map((file) => file.path).sort()).toEqual(['extra.txt', name]);
  expect(await readTurnFileChange(sessionId, turnId, name)).toMatchObject({
    before: null,
    after: 'final',
  });
});

it('工作目录为符号链接或路径别名时仍能追踪相对与绝对写文件', async () => {
  const aliasCwd = join(root, 'project-alias');
  symlinkSync(cwd, aliasCwd, process.platform === 'win32' ? 'junction' : 'dir');
  const turn = randomUUID();
  beginTurnTracking({
    sessionId,
    turnId: turn,
    cwd: aliasCwd,
    isRemote: false,
    startedAt: '2026-10-19T00:00:00.000Z',
  });
  await simulateTool(
    turn,
    'write',
    { path: 'nested/file.txt', content: 'rel\n' },
    () => {
      mkdirSync(join(aliasCwd, 'nested'), { recursive: true });
      writeFileSync(join(aliasCwd, 'nested/file.txt'), 'rel\n');
    },
    { cwd: aliasCwd },
  );
  await simulateTool(
    turn,
    'write',
    { path: join(aliasCwd, 'abs.txt'), content: 'abs\n' },
    () => {
      writeFileSync(join(aliasCwd, 'abs.txt'), 'abs\n');
    },
    { cwd: aliasCwd },
  );
  await finishTurnTracking(sessionId, turn, 'completed');

  const summary = await readTurnChanges(sessionId, turn, true);
  expect(summary).toMatchObject({
    state: 'complete',
    files: [
      { path: 'abs.txt', status: 'added', stat: { added: 1, deleted: 0 } },
      { path: 'nested/file.txt', status: 'added', stat: { added: 1, deleted: 0 } },
    ],
  });
});
