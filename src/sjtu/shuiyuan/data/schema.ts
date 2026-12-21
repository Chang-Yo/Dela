import type { Schema } from '@dela/platform/ports';

// 旧版本保存的来源信息，升级时恢复标题和摘要。新导出直接写入项目目录。
export const shuiyuanSchema: Schema = {
  tables: [
    `CREATE TABLE IF NOT EXISTS shuiyuan_topics (
      topic_id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      excerpt TEXT,
      category_name TEXT,
      author TEXT,
      posts_count INTEGER,
      added_at TEXT NOT NULL,
      snapshot_status TEXT CHECK(snapshot_status IN ('saving', 'done', 'failed')),
      snapshot_at TEXT,
      snapshot_error TEXT
    )`,
  ],
};
