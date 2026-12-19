import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { coreSchema } from './schema';

let db: Database.Database;
beforeEach(() => {
  db = new Database(':memory:');
});
afterEach(() => db.close());

it.each(['fresh', 'upgrade'])(
  'initializes skill usage and preserves existing counts (%s)',
  (mode) => {
    const migrate = coreSchema.migrations!['20261219-skill-usage']!;
    if (mode === 'fresh') {
      for (const statement of coreSchema.tables) db.exec(statement);
    } else {
      db.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY); INSERT INTO sessions VALUES ('s1')");
      migrate(db);
      expect(db.prepare('SELECT id FROM sessions').get()).toEqual({ id: 's1' });
    }

    db.prepare('INSERT INTO skill_usage (skill_key, first_seen_at_ms) VALUES (?, ?)').run(
      'mail',
      100,
    );
    const read = db.prepare('SELECT * FROM skill_usage WHERE skill_key = ?');
    expect(read.get('mail')).toEqual({
      skill_key: 'mail',
      use_count: 0,
      last_used_at_ms: 0,
      first_seen_at_ms: 100,
    });
    db.exec("UPDATE skill_usage SET use_count = 2, last_used_at_ms = 300 WHERE skill_key = 'mail'");
    migrate(db);
    expect(read.get('mail')).toMatchObject({
      use_count: 2,
      last_used_at_ms: 300,
      first_seen_at_ms: 100,
    });
  },
);

it('keeps a session and its project id when upgrading away from the old project foreign key', () => {
  db.exec(`
    CREATE TABLE workspace_entries (id TEXT PRIMARY KEY);
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES workspace_entries(id) ON DELETE SET NULL,
      cwd TEXT,
      file TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '新对话',
      message_count INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      provider_id TEXT,
      model TEXT,
      effort TEXT,
      parent_id TEXT
    );
    INSERT INTO workspace_entries VALUES ('p1');
    INSERT INTO sessions (id, project_id, file, created_at, updated_at) VALUES ('s1', 'p1', 'f', 'now', 'now');
  `);
  coreSchema.migrations!['20261121-drop-project-fk']!(db);
  db.exec("DELETE FROM workspace_entries WHERE id='p1'");
  expect(db.prepare("SELECT project_id FROM sessions WHERE id='s1'").pluck().get()).toBe('p1');
  expect(db.pragma('foreign_key_list(sessions)')).toEqual([]);
  expect(db.pragma('index_list(sessions)')).toContainEqual(
    expect.objectContaining({ name: 'idx_sessions_visibility' }),
  );
});
