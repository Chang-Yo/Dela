import Database from 'better-sqlite3';
import { join } from 'node:path';
import { hostPorts, type SqlDatabase } from '../ports';

let scriptDatabase: Database.Database | undefined;

export function localDatabase(): SqlDatabase {
  const directory = process.env.DELA_USER_DATA;
  if (!directory) return hostPorts().database();
  scriptDatabase ??= new Database(join(directory, 'dela.db'), { fileMustExist: true });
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
