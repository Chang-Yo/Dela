// 启动恢复的回归：版本报错时导出本机数据、清除数据库文件组并重启。
// 断言落在「磁盘上还剩什么文件」和「是否真的走到了退出/重启」，而不是只看对话框被弹过。
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type MessagedDialog = {
  type?: string;
  message?: string;
  detail?: string;
  buttons?: string[];
  defaultId?: number;
  cancelId?: number;
};

const state = vi.hoisted(() => ({
  root: '',
  documents: '',
  /** 每个对话框按顺序弹出这里的答案，没排到的一律当 0（默认按钮）。 */
  responses: [] as number[],
  /** 导出替身的结果队列：Error 实例照抛，其余照返回。 */
  results: [] as unknown[],
  exports: [] as Array<{ database: unknown; storage: string }>,
  messages: [] as MessagedDialog[],
  errorBoxes: [] as Array<{ title: string; content: string }>,
  exits: [] as number[],
  relaunched: 0,
  failDelete: false,
}));

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'documents' ? state.documents : state.root),
    relaunch: () => {
      state.relaunched += 1;
    },
    exit: (code: number) => {
      state.exits.push(code);
    },
  },
  dialog: {
    showMessageBox: async (options: MessagedDialog) => {
      state.messages.push(options);
      return { response: state.responses.shift() ?? 0 };
    },
    showErrorBox: (title: string, content: string) => {
      state.errorBoxes.push({ title, content });
    },
  },
}));

// 只让删除数据库文件组失败，验证「清除失败也不假装成功」；其余文件操作照常。
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    rmSync: (
      path: Parameters<typeof actual.rmSync>[0],
      options?: Parameters<typeof actual.rmSync>[1],
    ) => {
      if (state.failDelete && String(path).includes('dela.db')) throw new Error('EBUSY');
      return actual.rmSync(path, options);
    },
  };
});

// 导出实现由设置模块提供：这里换成可编排结果的替身，但注入的数据库连接与存储位置照原样收到。
vi.mock('../../../modules/settings', () => ({
  exportUserData: async (_window: unknown, source: { database: unknown; storage: string }) => {
    state.exports.push(source);
    const next = state.results.shift();
    if (next instanceof Error) throw next;
    return next;
  },
}));

import { DatabaseVersionError } from '../database';
import { UnsupportedDataVersionError } from '../migrations';
import { clearLocalDatabase, isDatabaseVersionError, recoverDatabase } from '../recovery';
import { storageDirectoryOf } from '../storage';
import { provideTestHostPorts } from '../../../core/test/host-mock';

let base = '';

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dela-recovery-'));
  state.root = join(base, 'userData');
  state.documents = join(base, 'documents');
  mkdirSync(state.root, { recursive: true });
  mkdirSync(state.documents, { recursive: true });
  state.responses = [];
  state.results = [];
  state.exports = [];
  state.messages = [];
  state.errorBoxes = [];
  state.exits = [];
  state.relaunched = 0;
  state.failDelete = false;
  provideTestHostPorts({
    paths: {
      userData: () => state.root,
      home: () => join(base, 'home'),
      documents: () => state.documents,
      storage: () => join(state.documents, 'Dela'),
    },
    database: () => {
      throw new Error('数据库尚未打开');
    },
  });
  // 故障库真的躺在 userData 里；恢复流程会重新打开它读存储位置并做快照。
  const db = new Database(join(state.root, 'dela.db'));
  db.exec('CREATE TABLE workspace_settings(key TEXT PRIMARY KEY, value TEXT)');
  db.close();
  // 与数据库无关的本机数据：清除范围只该是数据库文件组，它必须留到最后。
  writeFileSync(join(state.root, 'pi.json'), 'keep');
});

afterEach(() => {
  state.failDelete = false;
  rmSync(base, { recursive: true, force: true });
});

it('只把两类版本错误当作版本不符', () => {
  expect(isDatabaseVersionError(new UnsupportedDataVersionError(3))).toBe(true);
  expect(
    isDatabaseVersionError(
      new DatabaseVersionError('数据库格式不受支持，请使用当前版本创建的数据目录'),
    ),
  ).toBe(true);
  expect(isDatabaseVersionError(new Error('数据库尚未打开'))).toBe(false);
  expect(isDatabaseVersionError('数据库格式不受支持')).toBe(false);
});

it('清除只删数据库文件组', () => {
  for (const name of ['dela.db-wal', 'dela.db-shm', 'dela.db-journal'])
    writeFileSync(join(state.root, name), 'stale');
  clearLocalDatabase();
  for (const name of ['dela.db', 'dela.db-wal', 'dela.db-shm', 'dela.db-journal'])
    expect(existsSync(join(state.root, name))).toBe(false);
  expect(existsSync(join(state.root, 'pi.json'))).toBe(true);
});

it('库里没有存储位置设置时退回默认目录', () => {
  const bare = new Database(join(base, 'bare.db'));
  try {
    // 连表都没有的库也不该让恢复流程中断。
    expect(storageDirectoryOf(bare)).toBe(join(state.documents, 'Dela'));
  } finally {
    bare.close();
  }
});

it('选出导出并备份成功后清除数据库并重启', async () => {
  const storage = join(base, '自定义存储位置');
  mkdirSync(storage, { recursive: true });
  const db = new Database(join(state.root, 'dela.db'));
  db.prepare('INSERT INTO workspace_settings VALUES (?, ?)').run('storage-directory', storage);
  db.close();

  state.responses = [0];
  state.results = [{ status: 'exported', path: join(base, '备份'), skipped: [] }];

  await recoverDatabase('数据库由更新版本的 Dela 创建，请升级到最新版本');

  expect(state.exports).toHaveLength(1);
  // 注入来源从故障库里现读到了自定义存储位置，说明导出发生在删除之前、库还是完整的。
  expect(state.exports[0]?.storage).toBe(storage);
  expect(state.messages[0]).toMatchObject({
    type: 'error',
    message: 'Dela 无法启动',
    detail: '数据库由更新版本的 Dela 创建，请升级到最新版本',
    buttons: ['导出并清除本机数据', '退出'],
    defaultId: 1,
    cancelId: 1,
  });
  expect(state.exits).toEqual([0]);
  expect(state.relaunched).toBe(1);
  expect(existsSync(join(state.root, 'dela.db'))).toBe(false);
  expect(existsSync(join(state.root, 'pi.json'))).toBe(true);
  expect(state.messages.at(-1)?.detail).toContain(join(base, '备份'));
});

it('选择退出时什么都不动', async () => {
  state.responses = [1];

  await recoverDatabase('本机数据来自过旧的 Dela 版本（数据格式 v3），无法自动升级。');

  expect(state.exports).toEqual([]);
  expect(state.exits).toEqual([1]);
  expect(state.relaunched).toBe(0);
  expect(state.messages).toHaveLength(1);
  expect(existsSync(join(state.root, 'dela.db'))).toBe(true);
});

it('导出对话框取消时不清除数据', async () => {
  state.responses = [0];
  state.results = [{ status: 'cancelled' }];

  await recoverDatabase('数据库格式不受支持，请使用当前版本创建的数据目录');

  expect(state.exports).toHaveLength(1);
  expect(state.exits).toEqual([1]);
  expect(state.relaunched).toBe(0);
  expect(existsSync(join(state.root, 'dela.db'))).toBe(true);
});

it('导出抛错时保留数据库，只报错退出', async () => {
  state.responses = [0];
  state.results = [new Error('EBUSY: resource busy')];

  await recoverDatabase('数据库格式不受支持，请使用当前版本创建的数据目录');

  expect(state.errorBoxes).toEqual([
    { title: '导出本机数据失败', content: 'EBUSY: resource busy' },
  ]);
  expect(state.exits).toEqual([1]);
  expect(state.relaunched).toBe(0);
  expect(existsSync(join(state.root, 'dela.db'))).toBe(true);
});

it('导出位置不可用时警告并可重新选择，成功后才清除', async () => {
  state.responses = [0, 0, 0];
  state.results = [
    { status: 'failed', reason: '不能保存到 Dela 的数据目录里，请另选一个位置' },
    { status: 'exported', path: join(base, '备份'), skipped: [] },
  ];

  await recoverDatabase('数据库格式不受支持，请使用当前版本创建的数据目录');

  expect(state.exports).toHaveLength(2);
  expect(state.messages[1]).toMatchObject({
    type: 'warning',
    message: '导出位置不可用',
    detail: '不能保存到 Dela 的数据目录里，请另选一个位置',
    buttons: ['重新选择'],
  });
  expect(state.messages[2]).toMatchObject({ type: 'info', message: '本机数据已导出并清除' });
  expect(state.exits).toEqual([0]);
  expect(state.relaunched).toBe(1);
  expect(existsSync(join(state.root, 'dela.db'))).toBe(false);
});

it('清除失败时保留数据，只报错退出', async () => {
  state.failDelete = true;
  state.responses = [0];
  state.results = [{ status: 'exported', path: join(base, '备份'), skipped: [] }];

  await recoverDatabase('数据库格式不受支持，请使用当前版本创建的数据目录');

  expect(state.errorBoxes).toEqual([{ title: '清除本机数据失败', content: 'EBUSY' }]);
  expect(state.exits).toEqual([1]);
  expect(state.relaunched).toBe(0);
  expect(existsSync(join(state.root, 'dela.db'))).toBe(true);
});
