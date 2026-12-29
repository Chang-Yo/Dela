import Database from 'better-sqlite3';
import { join } from 'node:path';
import { hostPorts, type SqlDatabase } from '../ports';

let scriptDatabase: Database.Database | undefined;

export function localDatabase(): SqlDatabase {
  const directory = process.env.DELA_USER_DATA;
  if (!directory) return hostPorts().database();
  if (!scriptDatabase) {
    scriptDatabase = new Database(join(directory, 'dela.db'), { fileMustExist: true });
    scriptDatabase.pragma('busy_timeout = 5000');
    scriptDatabase.pragma('synchronous = NORMAL');
  }
  return scriptDatabase;
}

export function localUserData(): string {
  return process.env.DELA_USER_DATA || hostPorts().paths.userData();
}

export function localStorage(): string {
  return process.env.DELA_STORAGE || hostPorts().paths.storage();
}

export function closeScriptDatabase(): void {
  scriptDatabase?.close();
  scriptDatabase = undefined;
}
