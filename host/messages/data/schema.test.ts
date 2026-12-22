import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { notificationsSchema } from './schema';

let db: Database.Database;
beforeEach(() => {
  db = new Database(':memory:');
});
afterEach(() => db.close());

it('preserves old notices and refreshes and allows a new source in both upgraded tables', () => {
  db.exec(`
    CREATE TABLE notifications (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL CHECK(source IN ('mail', 'shuiyuan', 'jwc', 'canvas')),
      account_key TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      read_at TEXT,
      source_unread INTEGER NOT NULL DEFAULT 1,
      href TEXT NOT NULL,
      category TEXT,
      count INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE notification_refreshes (
      source TEXT NOT NULL CHECK(source IN ('mail', 'shuiyuan', 'jwc', 'canvas')),
      account_key TEXT NOT NULL,
      last_success_at TEXT,
      error TEXT,
      PRIMARY KEY (source, account_key)
    );
    INSERT INTO notifications (id, source, account_key, title, created_at, href) VALUES ('n1', 'mail', 'a', '新邮件', 'now', 'x');
    INSERT INTO notification_refreshes (source, account_key) VALUES ('jwc', 'a');
  `);
  notificationsSchema.migrations!['20261121-open-sources']!(db);
  expect(db.prepare("SELECT title FROM notifications WHERE id='n1'").pluck().get()).toBe('新邮件');
  expect(db.prepare('SELECT source FROM notification_refreshes').pluck().all()).toEqual(['jwc']);
  db.exec(`
    INSERT INTO notifications (id, source, account_key, title, created_at, href) VALUES ('n2', 'todo', 'a', '待办', 'now', 'x');
    INSERT INTO notification_refreshes (source, account_key) VALUES ('todo', 'a');
  `);
  expect(db.pragma('index_list(notifications)')).toContainEqual(
    expect.objectContaining({ name: 'idx_notifications_account_source_created' }),
  );
});

it('keeps the user’s message alert preference', () => {
  db.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  db.prepare('INSERT INTO workspace_settings VALUES (?, ?)').run('campus-notifications', 'false');
  notificationsSchema.migrations!['20261121-rename-alerts-setting']!(db);
  expect(
    db
      .prepare('SELECT value FROM workspace_settings WHERE key=?')
      .get('notifications-message-alerts'),
  ).toEqual({ value: 'false' });
  expect(
    db.prepare('SELECT value FROM workspace_settings WHERE key=?').get('campus-notifications'),
  ).toBeUndefined();
});
