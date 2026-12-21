import Database from 'better-sqlite3';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { initializeDatabase } from './schema';
export { SCHEMA_VERSION } from './schema';
import { hostPorts, type Schema } from '@dela-agent/platform/ports';

let database: Database.Database | null = null;

export function openDatabase(modules: { id: string; schema?: Schema }[]): Database.Database {
  closeDatabase();
  const dir = hostPorts().paths.userData();
  mkdirSync(dir, { recursive: true });
  const db = new Database(join(dir, 'dela.db'));
  try {
    initializeDatabase(db, modules);
  } catch (error) {
    db.close();
    throw error;
  }
  database = db;
  return db;
}

export function getDatabase(): Database.Database {
  if (!database) throw new Error('数据库尚未打开');
  return database;
}

export function closeDatabase(): void {
  database?.close();
  database = null;
}
