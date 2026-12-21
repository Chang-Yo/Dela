import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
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
    core: { sessions: 1, projectShortcuts: null, pendingReferences: null, failedReferences: null },
    extensions: { todo: 1, automationTasks: null },
    campus: {
      drafts: 1,
      preparedMail: 1,
      canvasCacheRecords: 0,
      canvasCacheFiles: null,
      topicSnapshots: null,
    },
    settings: {
      providers: { inline: 1 },
      webSearch: { inline: 1 },
      mcpServers: { total: 2, inline: 1 },
    },
    credentials: { sealed: 1, keyring: 0 },
  });
  expect(snapshot(root)).toEqual(before);
});

it('旧快捷方式与课件目录分别盘点，跳过未完成的下载、其他项目和链接目录', () => {
  const { root, path } = fixture(14);
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      CREATE TABLE workspace_entries (kind TEXT, source_id TEXT);
      INSERT INTO workspace_entries VALUES ('source','file:7'),('source','assignment:3'),('project',NULL);
      CREATE TABLE canvas_sources (id TEXT PRIMARY KEY, data TEXT);
      INSERT INTO canvas_sources VALUES ('file:7','${privateText}'),('assignment:3','${privateText}');
      CREATE TABLE shuiyuan_topics (topic_id INTEGER);
      INSERT INTO shuiyuan_topics VALUES (1);
    `);
    for (const id of [1, 2, 3]) {
      db.prepare('INSERT INTO workspace_settings VALUES (?,?)').run(
        'canvas-file:' + id,
        join(root, privateText, id + '.pdf'),
      );
    }
  } finally {
    db.close();
  }
  const workspace = join(root, '工作目录');
  const old = join(workspace, '课程资料', privateText);
  const recent = join(workspace, 'courses', 'term-2026-fall', privateText);
  const unrelated = join(workspace, 'workspace');
  for (const folder of [old, recent, unrelated]) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, privateText + '.pdf'), privateText);
  }
  writeFileSync(join(recent, '.DS_Store'), privateText);
  writeFileSync(join(recent, 'downloading.part'), privateText);
  symlinkSync(unrelated, join(recent, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  const before = snapshot(root);
  const result = inspect(root);
  expect(result.status).toBe(0);
  const report = JSON.parse(result.stdout);
  expect(report).toMatchObject({
    core: { workspaceEntries: 3, projectShortcuts: 2, pendingReferences: null },
    campus: {
      canvasSources: 2,
      canvasFiles: 1,
      canvasCacheRecords: 3,
      canvasCacheFiles: 2,
      topics: 1,
      topicSnapshots: null,
    },
  });
  expect(report.notes.join(' ')).toMatch(/快捷方式/);
  expect(report.notes.join(' ')).toMatch(/课件/);
  expect(report.notes.join(' ')).toMatch(/快照目录/);
  expect(snapshot(root)).toEqual(before);
});

it('区分待恢复的引用、失败记录、旧水源快照和未完成草稿，只检测密钥是否存在', () => {
  const { root, path, data } = fixture(18);
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      CREATE TABLE workspace_entries (kind TEXT);
      CREATE TABLE workspace_legacy_references (source_id TEXT, error TEXT);
      INSERT INTO workspace_legacy_references VALUES ('canvas-file:12','${privateText}'),('shuiyuan-topic:14',NULL);
      CREATE TABLE canvas_sources (id TEXT);
      INSERT INTO canvas_sources VALUES ('canvas-file:12'),('canvas-page:1:intro');
    `);
  } finally {
    db.close();
  }
  const folder = join(data, 'shuiyuan-snapshots');
  for (const name of ['14', '14.partial', '15', privateText])
    mkdirSync(join(folder, name), { recursive: true });
  writeFileSync(join(folder, '14', 'index.json'), privateText);
  writeFileSync(join(folder, '14.partial', 'posts.ndjson'), privateText);
  writeFileSync(join(folder, privateText, 'index.json'), privateText);
  const before = snapshot(root);
  const result = inspect(root);
  expect(result.status).toBe(0);
  const report = JSON.parse(result.stdout);
  expect(report).toMatchObject({
    core: { projectShortcuts: 0, pendingReferences: 2, failedReferences: 1 },
    campus: { canvasFiles: 1, topicSnapshots: { snapshots: 1, drafts: 1, keyPresent: false } },
  });
  expect(report.notes.join(' ')).toMatch(/快照密钥/);
  expect(snapshot(root)).toEqual(before);
  writeFileSync(join(folder, 'key.bin'), privateText);
  expect(JSON.parse(inspect(root).stdout).campus.topicSnapshots.keyPresent).toBe(true);
});

it('缺少旧字段时仅相应计数为 null，保留仍能确定的数量', () => {
  const { root, path } = fixture(6);
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      CREATE TABLE workspace_entries (id TEXT);
      INSERT INTO workspace_entries VALUES ('${privateText}');
      CREATE TABLE workspace_legacy_references (id TEXT);
      INSERT INTO workspace_legacy_references VALUES ('${privateText}');
      CREATE TABLE canvas_sources (data TEXT);
      ALTER TABLE workspace_settings RENAME COLUMN key TO old_key;
    `);
  } finally {
    db.close();
  }
  const result = inspect(root);
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    database: { legacyWebSearch: null },
    core: {
      workspaceEntries: 1,
      projectShortcuts: null,
      pendingReferences: 1,
      failedReferences: null,
    },
    campus: { canvasSources: 0, canvasFiles: null, canvasCacheRecords: null, drafts: null },
  });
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

it('离线导出未发送草稿和附件，不信任附件路径，不覆盖既有文件或修改备份', () => {
  const { root, data, path } = fixture(18);
  const destination = mkdtempDisposableSync(join(tmpdir(), 'dela-recovered-'));
  onTestFinished(() => destination.remove());
  const id = 'c1921801-2e4b-4b91-81b0-f4666d4f226c';
  const db = new DatabaseSync(path);
  try {
    db.exec('DELETE FROM workspace_settings');
    const save = db.prepare('INSERT INTO workspace_settings VALUES(?,?)');
    save.run('mail-draft:' + id, '{}');
    const mail = {
      to: ['person@example.org'],
      subject: '待核实',
      text: privateText,
      attachments: [{ type: 'file', path: 'never-read' }],
    };
    save.run('email-draft:2', JSON.stringify(mail));
    save.run('mail-prepared:3', JSON.stringify({ ...mail, sentAt: '2026-01-01' }));
  } finally {
    db.close();
  }
  const drafts = join(data, 'mail-drafts');
  mkdirSync(drafts);
  writeFileSync(
    join(drafts, id + '.json'),
    JSON.stringify({
      id,
      subject: '实验草稿',
      recipientText: 'person@example.org',
      text: privateText,
      html: '',
      files: [
        {
          kind: 'attachment',
          name: '../../wrong.pdf',
          data: Buffer.from('saved').toString('base64'),
        },
      ],
    }),
  );
  const before = snapshot(root);
  const run = () =>
    spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'recover-campus.ts'), root, destination.path],
      { encoding: 'utf8' },
    );
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout + result.stderr).not.toContain(privateText);
  const folder = join(destination.path, '邮件草稿');
  expect(readdirSync(folder).sort()).toEqual(['0001', '0002']);
  expect(readFileSync(join(folder, '0001', '草稿.txt'), 'utf8')).toContain('请手动核对原件');
  expect(readFileSync(join(folder, '0002', '草稿.txt'), 'utf8')).toContain(privateText);
  expect(readFileSync(join(folder, '0002', '附件-1.bin'), 'utf8')).toBe('saved');
  expect(readdirSync(destination.path)).toEqual(['邮件草稿']);
  const exported = snapshot(destination.path);
  expect(run().status).toBe(1);
  expect(snapshot(destination.path)).toEqual(exported);
  expect(snapshot(root)).toEqual(before);
});
