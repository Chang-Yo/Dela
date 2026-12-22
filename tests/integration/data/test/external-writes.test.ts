import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SqlDatabase } from '@dela-agent/platform/ports';
import { provideTestHostPorts } from '@dela-agent/harness/testing';
import { checkExternalWrites, onExternalWrites } from '@dela-agent/platform/data/external-writes';

let directory: string;
let main: DatabaseSync;
let script: DatabaseSync;
let stop: (() => void) | undefined;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'dela-external-writes-'));
  const path = join(directory, 'dela.db');
  main = new DatabaseSync(path);
  main.exec('PRAGMA journal_mode = WAL');
  main.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  script = new DatabaseSync(path);
  provideTestHostPorts({ database: () => main as unknown as SqlDatabase });
});

afterEach(() => {
  stop?.();
  stop = undefined;
  script.close();
  main.close();
  rmSync(directory, { recursive: true, force: true });
});

it('只在其他连接提交写入后通知，本连接的写入和无变化的轮询都不触发', () => {
  const listener = vi.fn();
  stop = onExternalWrites(listener);
  checkExternalWrites();
  main.prepare("INSERT INTO workspace_settings VALUES ('own', '1')").run();
  checkExternalWrites();
  expect(listener).not.toHaveBeenCalled();
  script.prepare("INSERT INTO workspace_settings VALUES ('script', '1')").run();
  checkExternalWrites();
  checkExternalWrites();
  expect(listener).toHaveBeenCalledTimes(1);
});

it('一个订阅者出错不影响其他订阅者，取消订阅后不再通知', () => {
  const failing = vi.fn(() => {
    throw new Error('boom');
  });
  const healthy = vi.fn();
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const stopFailing = onExternalWrites(failing);
  stop = onExternalWrites(healthy);
  script.prepare("INSERT INTO workspace_settings VALUES ('a', '1')").run();
  checkExternalWrites();
  expect(healthy).toHaveBeenCalledTimes(1);
  expect(error).toHaveBeenCalled();
  stopFailing();
  script.prepare("INSERT INTO workspace_settings VALUES ('b', '1')").run();
  checkExternalWrites();
  expect(failing).toHaveBeenCalledTimes(1);
  expect(healthy).toHaveBeenCalledTimes(2);
  error.mockRestore();
});
