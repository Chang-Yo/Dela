import type { Schema } from '../../../core/ports';

export const noticeSchema: Schema = {
  tables: [
    `CREATE TABLE IF NOT EXISTS notice_feeds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      etag TEXT,
      modified TEXT,
      seen TEXT NOT NULL DEFAULT '[]',
      checked_at INTEGER NOT NULL DEFAULT 0,
      synced_at TEXT
    )`,
  ],
};
