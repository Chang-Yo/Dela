import { join } from 'node:path';
import Database from 'better-sqlite3';
import { getDatabase } from './database';
import { hostPorts } from '../../core/ports';

/** 从给定连接读存储位置；过旧的库还没有这张表，读不到就用默认位置。 */
export function storageDirectoryOf(database: Database.Database): string {
  try {
    const row = database
      .prepare("SELECT value FROM workspace_settings WHERE key='storage-directory'")
      .get() as { value: string } | undefined;
    if (row?.value) return row.value;
  } catch {
    // 表不存在的库走默认位置。
  }
  return join(hostPorts().paths.documents(), 'Dela');
}

export function storageDirectory() {
  return storageDirectoryOf(getDatabase());
}

export function setStorageDirectory(path: string) {
  getDatabase()
    .prepare("INSERT OR REPLACE INTO workspace_settings VALUES ('storage-directory', ?)")
    .run(path);
}
