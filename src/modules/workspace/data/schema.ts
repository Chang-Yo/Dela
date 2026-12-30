import type { Schema } from '../../../core/ports';

const legacyReferences = `CREATE TABLE IF NOT EXISTS workspace_legacy_references (
  id TEXT PRIMARY KEY, parent_id TEXT REFERENCES workspace_entries(id) ON DELETE SET NULL,
  name TEXT NOT NULL, source_id TEXT, local_path TEXT, updated_at TEXT NOT NULL,
  recovered INTEGER NOT NULL DEFAULT 0, draft INTEGER NOT NULL DEFAULT 0, error TEXT
)`;
export const workspaceSchema: Schema = {
  tables: [
    `CREATE TABLE IF NOT EXISTS workspace_entries (
      id TEXT PRIMARY KEY,
      parent_id TEXT REFERENCES workspace_entries(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      local_path TEXT,
      remote_id TEXT REFERENCES remotes(id) ON DELETE RESTRICT,
      updated_at TEXT NOT NULL
    )`,
    legacyReferences,
    `CREATE INDEX IF NOT EXISTS workspace_parent ON workspace_entries(parent_id)`,
    `CREATE INDEX IF NOT EXISTS idx_workspace_local_path ON workspace_entries(local_path) WHERE local_path IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_workspace_kind_remote ON workspace_entries(kind, remote_id)`,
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
    '20261202-retire-project-shortcuts': (db) => {
      db.exec(legacyReferences);
      db.exec(`INSERT INTO workspace_legacy_references (id,parent_id,name,source_id,local_path,updated_at)
        SELECT e.id,e.parent_id,e.name,e.source_id,coalesce(e.local_path,p.local_path),e.updated_at
        FROM workspace_entries e LEFT JOIN workspace_entries p ON p.id=e.parent_id
        WHERE e.kind='source'`);
      db.exec("DELETE FROM workspace_entries WHERE kind='source'");
    },
    '20261202-retire-source-ids': (db) => {
      db.exec('ALTER TABLE workspace_entries DROP COLUMN source_id');
    },
    '20261229-workspace-indexes': (db) => {
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_workspace_local_path ON workspace_entries(local_path) WHERE local_path IS NOT NULL',
      );
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_workspace_kind_remote ON workspace_entries(kind, remote_id)',
      );
    },
  },
};
