import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { TOOL_ERROR_CODES, type ToolTelemetry } from './tool-telemetry';

const maxBytes = 2 * 1024 * 1024;
const privateFile = { mode: 0o600, flag: 'wx' };
const builtin = z.enum([
  'read',
  'write',
  'edit',
  'bash',
  'grep',
  'find',
  'ls',
  'skill',
  'run_code',
  'tool_search',
  'mcp_invoke',
  'task',
  'task_stop',
  'task_output',
  'session_read',
  'session_search',
  'web_search',
  'web_fetch',
  'read_document',
]);
const errorCode = z.enum(TOOL_ERROR_CODES);
const callId = z.string().regex(/^call_[a-f0-9]{16}$/);
// 落盘和导出共用白名单。CSV 的每列只允许非负数、固定枚举或带字母前缀的代号。
const record = z.object({
  timeMs: z.int().nonnegative(),
  tool: builtin.or(z.string().regex(/^external_[a-f0-9]{16}$/)),
  app: z
    .string()
    .regex(/^app_[a-f0-9]{16}$/)
    .optional(),
  version: z
    .string()
    .max(42)
    .regex(/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/)
    .optional(),
  scope: z.enum(['parent', 'child']),
  callId,
  parentId: callId.nullable(),
  durationMs: z.number().nonnegative(),
  status: z.enum(['ok', 'error', 'cancelled', 'unknown']),
  permission: z.enum(['allowed', 'denied', 'unknown']),
  errorCode: errorCode.nullable(),
});
type ToolRecord = z.infer<typeof record>;

function localSalt(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, 'tools.salt');
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file) {
    const salt = randomBytes(32);
    writeFileSync(path, salt, privateFile);
    return salt;
  }
  if (!file.isFile() || file.size !== 32) throw new Error('工具日志的本地标识文件无效');
  return readFileSync(path);
}

export function createToolLog(directory: string) {
  const path = join(directory, 'tools.jsonl');
  let salt: Buffer | undefined;
  return (event: ToolTelemetry) => {
    try {
      salt ??= localSalt(directory);
      const key = salt;
      const hash = (...parts: string[]) =>
        createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex').slice(0, 16);
      const id = (value: string) => `call_${hash(event.sessionId, value)}`;
      const parent = event.parentToolCallId;
      const row = record.parse({
        timeMs: Date.now(),
        tool: builtin.safeParse(event.toolName).data ?? `external_${hash(event.toolName)}`,
        ...(event.app && { app: 'app_' + hash('app', event.app.id), version: event.app.version }),
        scope: parent === undefined ? 'parent' : 'child',
        callId: id(event.toolCallId),
        parentId: parent === undefined ? null : id(parent),
        durationMs: event.durationMs,
        status: event.status,
        permission: event.permission,
        errorCode: errorCode.safeParse(event.errorCode).data ?? null,
      });
      const line = JSON.stringify(row) + '\n';
      const file = lstatSync(path, { throwIfNoEntry: false });
      if (file && !file.isFile()) return;
      if (file && file.size + Buffer.byteLength(line) > maxBytes)
        renameSync(path, join(directory, 'tools.1.jsonl'));
      appendFileSync(path, line, { mode: 0o600 });
    } catch {
      // 日志目录不可写或空间不足时，工具仍按原结果返回。
    }
  };
}

function readEvents(directory: string) {
  const events: ToolRecord[] = [];
  for (const name of ['tools.1.jsonl', 'tools.jsonl']) {
    const path = join(directory, name);
    const file = lstatSync(path, { throwIfNoEntry: false });
    if (!file?.isFile() || file.size > maxBytes) continue;
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line) continue;
      try {
        const row = record.safeParse(JSON.parse(line));
        if (row.success) events.push(row.data);
      } catch {
        // 进程中断可能留下不完整的一行。
      }
    }
  }
  return events;
}

function summarize(events: ToolRecord[]) {
  const groups = new Map<string, ToolRecord[]>();
  for (const event of events) {
    const key = [event.scope, event.tool, event.app, event.version].join(':');
    const group = groups.get(key);
    if (group) group.push(event);
    else groups.set(key, [event]);
  }
  return [...groups.values()].map((rows) => {
    const { tool, scope, app, version } = rows[0]!;
    const times = rows.map((row) => row.durationMs).sort((a, b) => a - b);
    const percentile = (p: number) => times[Math.ceil(times.length * p) - 1]!;
    const errorCodes: Record<string, number> = {};
    for (const { errorCode: code } of rows)
      if (code) errorCodes[code] = (errorCodes[code] ?? 0) + 1;
    return {
      tool,
      ...(app && { app, version }),
      scope,
      calls: rows.length,
      failures: rows.filter((row) => row.status === 'error').length,
      cancelled: rows.filter((row) => row.status === 'cancelled').length,
      unknown: rows.filter((row) => row.status === 'unknown').length,
      p50Ms: percentile(0.5),
      p95Ms: percentile(0.95),
      allowed: rows.filter((row) => row.permission === 'allowed').length,
      denied: rows.filter((row) => row.permission === 'denied').length,
      permissionUnknown: rows.filter((row) => row.permission === 'unknown').length,
      errorCodes,
    };
  });
}

export function readToolStats(directory: string) {
  return summarize(readEvents(directory));
}

export function exportToolLog(directory: string, outputDir: string) {
  const events = readEvents(directory);
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  const base = join(outputDir, 'tools-' + randomUUID());
  const json = base + '.json';
  const csv = base + '.csv';
  const columns = record.keyof().options;
  const lines = [
    columns.join(','),
    ...events.map((row) => columns.map((key) => row[key]).join(',')),
  ];
  writeFileSync(json, JSON.stringify({ events, stats: summarize(events) }) + '\n', privateFile);
  writeFileSync(csv, lines.join('\r\n') + '\r\n', privateFile);
  return { count: events.length, json, csv };
}
