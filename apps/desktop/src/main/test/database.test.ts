import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { ModuleDefinition } from '../../../../../host/module';

vi.mock('electron', () => ({}));

import {
  closeDatabase,
  getDatabase,
  openDatabase,
  SCHEMA_VERSION,
} from '@dela-agent/harness/database';
import { modules } from '../../bootstrap/modules';
import { v17ToBaseline } from '../migrations/v17tobaseline';
import { coreSchema } from '@dela-agent/harness/schema';
import { provideTestHostPorts } from '@dela-agent/harness/testing';

let root = '';

function freshRoot(): string {
  root = mkdtempSync(join(tmpdir(), 'dela-db-'));
  provideTestHostPorts({ paths: { userData: () => root } });
  return root;
}

const applied = () =>
  (
    getDatabase().prepare('SELECT module, name FROM schema_migrations').all() as {
      module: string;
      name: string;
    }[]
  ).map((row) => `${row.module}/${row.name}`);

afterEach(() => {
  closeDatabase();
  rmSync(root, { recursive: true, force: true });
});

describe('current database format', () => {
  it('creates and reopens the current database without losing data', () => {
    freshRoot();
    const db = openDatabase([]);
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    db.prepare('INSERT INTO workspace_settings VALUES (?, ?)').run('test', 'value');
    expect(
      openDatabase([]).prepare("SELECT value FROM workspace_settings WHERE key='test'").get(),
    ).toEqual({ value: 'value' });
  });

  it('rejects a database from a newer version without clearing its data', () => {
    freshRoot();
    const db = new Database(join(root, 'dela.db'));
    db.exec('CREATE TABLE sample (value TEXT)');
    db.exec("INSERT INTO sample VALUES ('keep')");
    db.pragma(`user_version = ${SCHEMA_VERSION + 1}`);
    db.close();
    expect(() => openDatabase([])).toThrow('数据库格式不受支持');
    const stored = new Database(join(root, 'dela.db'));
    expect(stored.prepare('SELECT value FROM sample').get()).toEqual({ value: 'keep' });
    stored.close();
  });
});

describe('module schemas', () => {
  const rename = vi.fn();
  const notes: ModuleDefinition = {
    id: 'notes',
    schema: {
      tables: ['CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT)'],
      migrations: { '20261101-rename-body': rename },
    },
  };

  it('新出现的模块按当前结构建表，已有迁移只记账不执行', () => {
    freshRoot();
    openDatabase([notes]).prepare("INSERT INTO notes (text) VALUES ('a')").run();
    openDatabase([notes]);
    expect(rename).not.toHaveBeenCalled();
    expect(applied()).toContain('notes/20261101-rename-body');
  });

  it('已有模块按日期、同日按模块 id 补跑迁移，任何一步失败都整体撤回', () => {
    freshRoot();
    const order: string[] = [];
    const step = (name: string) => () => void order.push(name);
    openDatabase([
      { id: 'b', schema: { tables: [] } },
      { id: 'a', schema: { tables: [] } },
    ]);
    openDatabase([
      {
        id: 'b',
        schema: { tables: [], migrations: { '20261102-x': step('b2'), '20261101-y': step('b1') } },
      },
      { id: 'a', schema: { tables: [], migrations: { '20261102-z': step('a2') } } },
    ]);
    expect(order).toEqual(['b1', 'a2', 'b2']);

    expect(() =>
      openDatabase([
        {
          id: 'a',
          schema: {
            tables: [],
            migrations: {
              '20261102-z': step('a2'),
              '20261103-make': (db) => void db.exec('CREATE TABLE made (id INTEGER)'),
              '20261104-fail': () => {
                throw new Error('boom');
              },
            },
          },
        },
      ]),
    ).toThrow('boom');
    expect(
      openDatabase([]).prepare("SELECT name FROM sqlite_master WHERE name = 'made'").get(),
    ).toBeUndefined();
    expect(applied()).not.toContain('a/20261103-make');
  });

  it('不认识的迁移说明数据来自更新版本；清单里没有的模块不管', () => {
    freshRoot();
    openDatabase([notes, { id: 'gone', schema: { tables: [] } }]);
    expect(() =>
      openDatabase([{ ...notes, schema: { ...notes.schema!, migrations: {} } }]),
    ).toThrow('更新版本');
    expect(openDatabase([notes])).toBeTruthy();
  });

  it('校园应用独立后原邮箱表和待确认邮件保持原样，供升级器读取', () => {
    const old = new Database(join(freshRoot(), 'dela.db'));
    try {
      v17ToBaseline(old);
      old.exec(`
        INSERT INTO mail_accounts (id, address, imap_host, imap_port, created_at)
          VALUES (21, 'me@example.com', 'imap.example.com', 993, '2026-11-02');
        INSERT INTO mail_folders (id, account_id, path, name) VALUES (32, 21, 'INBOX', '收件箱');
        INSERT INTO mail_messages (folder_id, uid, subject, body_text) VALUES (32, 43, '通知', '正文');
        INSERT INTO workspace_settings VALUES ('mail-draft:1', '本地草稿'), ('email-draft:2', '待确认');
      `);
    } finally {
      old.close();
    }
    const disabled = openDatabase(modules.filter((module) => module.id !== 'mail'));
    expect(
      disabled.prepare("SELECT value FROM workspace_settings WHERE key = 'email-draft:2'").get(),
    ).toEqual({ value: '待确认' });
    const restored = openDatabase(modules);
    const history =
      "SELECT name, applied_at FROM schema_migrations WHERE module = 'mail' ORDER BY name";
    const records = restored.prepare(history).all();
    expect(applied()).not.toContain('mail/20261121-rename-prepared-setting');
    const reopened = openDatabase(modules);
    expect(reopened.prepare(history).all()).toEqual(records);
    expect(
      reopened
        .prepare(`SELECT a.address, f.path, m.uid, m.body_text FROM mail_accounts a
      JOIN mail_folders f ON f.account_id = a.id JOIN mail_messages m ON m.folder_id = f.id`)
        .all(),
    ).toEqual([{ address: 'me@example.com', path: 'INBOX', uid: 43, body_text: '正文' }]);
    expect(
      reopened
        .prepare(
          "SELECT key, value FROM workspace_settings WHERE key LIKE '%draft:%' OR key LIKE 'mail-prepared:%' ORDER BY key",
        )
        .all(),
    ).toEqual([
      { key: 'email-draft:2', value: '待确认' },
      { key: 'mail-draft:1', value: '本地草稿' },
    ]);
    expect(reopened.pragma('foreign_key_check')).toEqual([]);
    expect(reopened.pragma('integrity_check', { simple: true })).toBe('ok');
  });

  it('清单里的模块都能建表，迁移名以日期开头', () => {
    freshRoot();
    expect(openDatabase(modules)).toBeTruthy();
    for (const schema of [coreSchema, ...modules.map((module) => module.schema)])
      for (const name of Object.keys(schema?.migrations ?? {}))
        expect(name).toMatch(/^\d{8}-[a-z0-9-]+$/);
  });
});
