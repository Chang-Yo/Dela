import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { createToolLog, exportToolLog, readToolStats } from '../tool-log';
import type { ToolTelemetry } from '../tool-telemetry';

function tempDir() {
  const root = mkdtempSync(join(tmpdir(), 'dela-tool-log-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const event: ToolTelemetry = {
  sessionId: 'private-session',
  toolName: 'edit',
  toolCallId: 'private-call',
  durationMs: 5,
  permission: 'allowed',
  status: 'ok',
};

it('按顶层和子调用分别统计耗时、拒绝和错误码，重开后工具代号不变', () => {
  const root = tempDir();
  const dir = join(root, 'logs');
  const log = createToolLog(dir);
  expect(existsSync(dir)).toBe(false);
  log({
    ...event,
    durationMs: 0,
    permission: 'denied',
    status: 'error',
    errorCode: 'EDIT_REQUIRES_READ',
  });
  log(event);
  log({ ...event, durationMs: 30 });
  const child = { ...event, parentToolCallId: event.toolCallId, toolCallId: 'private-child' };
  log(child);
  const external = { ...child, toolName: 'mcp__private-service__query', args: '/private/path' };
  log(external);
  createToolLog(dir)({ ...external, status: 'error', errorCode: 'private-error' });
  const stats = readToolStats(dir);
  expect(stats).toMatchObject([
    {
      tool: 'edit',
      scope: 'parent',
      calls: 3,
      failures: 1,
      p50Ms: 5,
      p95Ms: 30,
      allowed: 2,
      denied: 1,
      errorCodes: { EDIT_REQUIRES_READ: 1 },
    },
    { tool: 'edit', scope: 'child', calls: 1 },
    { tool: expect.stringMatching(/^external_/), scope: 'child', calls: 2 },
  ]);
  const path = join(dir, 'tools.jsonl');
  const data = readFileSync(path, 'utf8');
  expect(data).not.toContain('private');
  const first = JSON.parse(data.split('\n')[0]!);
  appendFileSync(path, JSON.stringify({ ...first, tool: '=private' }) + '\n{"unfinished":');
  const output = exportToolLog(dir, root);
  expect(output.count).toBe(6);
  const json = readFileSync(output.json, 'utf8');
  const csv = readFileSync(output.csv, 'utf8');
  expect(json + csv).not.toContain('private');
  expect(JSON.parse(json).stats).toEqual(stats);
  expect(JSON.parse(json).events[3].parentId).toBe(first.callId);
  expect(csv.trim().split('\n')).toHaveLength(7);
  expect(exportToolLog(dir, root).csv).not.toBe(output.csv);
});

it('日志只保留两份，写入失败不影响工具执行', () => {
  const root = tempDir();
  const path = join(root, 'tools.jsonl');
  const log = createToolLog(root);
  log(event);
  for (const durationMs of [10, 20]) {
    truncateSync(path, 2 * 1024 * 1024);
    log({ ...event, durationMs });
  }
  expect(readToolStats(root)).toMatchObject([{ calls: 2, p50Ms: 10, p95Ms: 20 }]);
  const blocked = join(root, 'file');
  writeFileSync(blocked, '');
  expect(() => createToolLog(blocked)(event)).not.toThrow();
});
