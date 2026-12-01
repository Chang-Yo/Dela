import type { Schema } from '../../../core/ports';

// 条目身份以路径为主，只有项目与项目快捷方式建行；远程项目的 local_path 是远端 POSIX 路径。
export const workspaceSchema: Schema = {
  tables: [
    `CREATE TABLE IF NOT EXISTS workspace_entries (
      id TEXT PRIMARY KEY,
      parent_id TEXT REFERENCES workspace_entries(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      source_id TEXT,
      local_path TEXT,
      remote_id TEXT REFERENCES remotes(id) ON DELETE RESTRICT,
      updated_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS workspace_parent ON workspace_entries(parent_id)`,
  ],
  migrations: {
    '20261121-rename-pending-move': (db) => {
      db.exec(
        "UPDATE workspace_settings SET key='workspace-pending-move' WHERE key='storage-move'",
      );
    },
    '20261202-retire-file-archive': (db) => {
      const id = '00000000-0000-4000-8000-000000000001';
      const folder = db
        .prepare("SELECT local_path AS path FROM workspace_entries WHERE id=? AND kind='folder'")
        .get(id) as { path: string | null } | undefined;
      if (!folder) return;
      db.prepare(
        "UPDATE workspace_entries SET local_path=? WHERE parent_id=? AND kind='source' AND local_path IS NULL",
      ).run(folder.path, id);
      db.prepare('UPDATE workspace_entries SET parent_id=NULL WHERE parent_id=?').run(id);
      db.prepare(`UPDATE workspace_settings SET value=json_set(value, '$.parentId', NULL)
        WHERE key='workspace-pending-move' AND json_valid(value) AND json_extract(value, '$.parentId')=?`).run(
        id,
      );
      db.prepare('DELETE FROM workspace_entries WHERE id=?').run(id);
    },
  },
};
