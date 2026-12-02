import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { coreSchema } from './schema';

let db: Database.Database;
beforeEach(() => {
  db = new Database(':memory:');
});
afterEach(() => db.close());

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
