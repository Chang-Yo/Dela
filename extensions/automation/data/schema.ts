import type { Schema } from '@dela-agent/platform/ports';

export const automationSchema: Schema = {
  tables: [
    'CREATE TABLE IF NOT EXISTS automation_tasks (id TEXT PRIMARY KEY, settings TEXT NOT NULL, enabled INTEGER NOT NULL, nextAt INTEGER)',
    'CREATE TABLE IF NOT EXISTS automation_runs (id TEXT PRIMARY KEY, taskId TEXT NOT NULL REFERENCES automation_tasks(id) ON DELETE CASCADE, sessionId TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, startedAt INTEGER NOT NULL, status TEXT NOT NULL, error TEXT)',
  ],
  migrations: {},
};
