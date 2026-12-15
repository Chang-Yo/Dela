import type { Schema } from '../../../core/ports';

const feedbackHistoryTable = `CREATE TABLE IF NOT EXISTS feedback_history (
      id INTEGER PRIMARY KEY,
      receipt TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL,
      content TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL
    )`;

export const settingsSchema: Schema = {
  tables: [
    feedbackHistoryTable,
    `CREATE TABLE IF NOT EXISTS consent_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      document TEXT NOT NULL,
      revision TEXT NOT NULL,
      app_version TEXT NOT NULL,
      accepted_at TEXT NOT NULL
    )`,
  ],
  migrations: {
    '20261215-feedback-history': (db) => {
      db.exec(feedbackHistoryTable);
    },
    // 待安装更新的标记改归更新模块；更新模块没有自己的表，由原主人设置模块改名。
    '20261121-move-pending-install': (db) => {
      db.exec(
        "UPDATE workspace_settings SET key='update-pending-install' WHERE key='pending-install'",
      );
    },
  },
};
