import type { Schema } from '@dela-agent/platform/ports';

const feedbackHistoryTable = `CREATE TABLE IF NOT EXISTS feedback_history (
      id INTEGER PRIMARY KEY,
      receipt TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL,
      content TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL
    )`;

const feedbackDetails = `
  ALTER TABLE feedback_history ADD COLUMN images TEXT;
  ALTER TABLE feedback_history ADD COLUMN reply TEXT NOT NULL DEFAULT '';
  ALTER TABLE feedback_history ADD COLUMN reply_updated_at INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE feedback_history ADD COLUMN reply_read_at INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE feedback_history ADD COLUMN resolved_at INTEGER;
`;

export const settingsSchema: Schema = {
  tables: [
    feedbackHistoryTable,
    feedbackDetails,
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
    '20261215-feedback-replies': (db) => {
      db.exec(feedbackDetails);
      db.prepare("UPDATE feedback_history SET resolved_at = ? WHERE status = 'resolved'").run(
        Date.now(),
      );
    },
    // 待安装更新的标记改归更新模块；更新模块没有自己的表，由原主人设置模块改名。
    '20261121-move-pending-install': (db) => {
      db.exec(
        "UPDATE workspace_settings SET key='update-pending-install' WHERE key='pending-install'",
      );
    },
  },
};
