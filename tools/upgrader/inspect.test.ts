import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, onTestFinished } from 'vitest';

const privateText = 'private-fixture-value';

function fixture(version: number) {
  const copy = mkdtempDisposableSync(join(tmpdir(), 'Dela 备份 #1-'));
  onTestFinished(() => copy.remove());
  const root = copy.path;
  const data = join(root, '应用数据');
  const config = join(root, '配置');
  mkdirSync(data);
  mkdirSync(config);
  const path = join(data, 'dela.db');
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA journal_mode=WAL;
      PRAGMA user_version=${version};
      CREATE TABLE sessions (title TEXT);
      INSERT INTO sessions VALUES ('${privateText}');
      CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT);
      INSERT INTO workspace_settings VALUES ('mail-draft:1', '${privateText}'), ('email-draft:2', '${privateText}');
      CREATE TABLE todo_items (id TEXT);
      INSERT INTO todo_items VALUES ('${privateText}');`);
    if (version < 13)
      db.prepare("INSERT INTO workspace_settings VALUES ('web-search-api', ?)").run(privateText);
    if (version === 18)
      db.exec(`CREATE TABLE schema_migrations (module TEXT, name TEXT, applied_at TEXT);
        INSERT INTO schema_migrations VALUES ('app','baseline',''), ('core','baseline',''), ('${privateText}','baseline','');
        CREATE TABLE automation_tasks (id TEXT);`);
  } finally {
    db.close();
  }
  return { root, data, config, path };
}

function inspect(...args: string[]) {
  const result = spawnSync(process.execPath, [join(import.meta.dirname, 'inspect.ts'), ...args], {
    encoding: 'utf8',
  });
  expect(result.error).toBeUndefined();
  for (const privateValue of [privateText, ...args])
    expect(result.stdout + result.stderr).not.toContain(privateValue);
  return result;
}

function snapshot(root: string) {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((name) => {
      const path = join(root, name);
      const stat = statSync(path);
      return [name, stat.mtimeMs, stat.isFile() ? readFileSync(path) : null];
    });
}

it('旧备份只汇总数量，保留数据库、草稿及明文配置的原始文件', () => {
  const { root, config, data } = fixture(17);
  writeFileSync(join(data, 'campus-session.bin'), privateText);
  writeFileSync(
    join(config, 'config.json'),
    JSON.stringify({
      providers: { [privateText]: { apiKey: privateText } },
      webSearch: { services: { search: { headers: { Authorization: privateText } } } },
    }),
  );
  writeFileSync(
    join(config, 'mcp.json'),
    JSON.stringify({
      mcpServers: {
        local: { env: { KEY: privateText } },
        empty: { headers: {} },
      },
    }),
  );
  const before = snapshot(root);
  const result = inspect(root);
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    database: { userVersion: 17, format: 'legacy', migrationRecords: null },
    core: { sessions: 1 },
    extensions: { todo: 1, automationTasks: null },
    campus: { drafts: 1, preparedMail: 1 },
    settings: {
      providers: { inline: 1 },
      webSearch: { inline: 1 },
      mcpServers: { total: 2, inline: 1 },
    },
    credentials: { sealed: 1, keyring: 0 },
  });
  expect(snapshot(root)).toEqual(before);
});

it('按模块区分数据和凭据引用，缺少迁移起点时停止', () => {
  const { root, data, config, path } = fixture(18);
  mkdirSync(join(data, 'apps'));
  writeFileSync(join(data, 'apps', 'apps.json'), JSON.stringify([{ id: privateText }]));
  mkdirSync(join(data, 'app-data'));
  mkdirSync(join(root, '工作目录', 'document-highlights'), { recursive: true });
  writeFileSync(join(data, privateText + '.secret'), privateText);
  writeFileSync(
    join(config, 'config.json'),
    JSON.stringify({ providers: { x: { delaSecret: privateText } } }),
  );
  const before = snapshot(root);
  const result = inspect(root);
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    database: { userVersion: 18, format: 'modular', migrationRecords: 3 },
    extensions: { automationTasks: 0 },
    folders: { apps: true, appData: true, documentHighlights: true },
    settings: { providers: { inline: 0, references: 1 }, mcpServers: null },
    credentials: { sealed: 0, keyring: 1 },
  });
  expect(snapshot(root)).toEqual(before);

  const db = new DatabaseSync(path);
  db.exec("DELETE FROM schema_migrations WHERE module='core'");
  db.close();
  expect(inspect(root).status).toBe(1);
});

it('必须明确指定导出副本，遇到日志或损坏的配置不输出原文', () => {
  const { root, config, data, path } = fixture(6);
  expect(inspect().status).toBe(1);
  expect(inspect(data).status).toBe(1);
  expect(JSON.parse(inspect(root).stdout).database.legacyWebSearch).toBe(true);
  writeFileSync(join(config, 'mcp.json'), `{"name":"${privateText}" invalid}`);
  expect(inspect(root).status).toBe(1);
  writeFileSync(join(config, 'mcp.json'), '{}');
  writeFileSync(path + '-wal', privateText);
  const before = snapshot(root);
  expect(inspect(root).status).toBe(1);
  expect(snapshot(root)).toEqual(before);
});
