import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { clip, errorCode, Redactor } from './redact';

export type LogChannel = 'dev' | 'stable';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal';
export type LogProcess = 'main' | 'renderer' | 'child';

export interface LogFields {
  message?: string;
  error?: unknown;
  sessionId?: string;
  turnId?: string;
  toolCallId?: string;
  parentToolCallId?: string;
  durationMs?: number;
  process?: LogProcess;
  data?: Record<string, unknown>;
}

export interface LogRecord {
  at: string;
  level: LogLevel;
  channel: LogChannel;
  run: string;
  seq: number;
  pid: number;
  process: LogProcess;
  area: string;
  event: string;
  sessionId?: string;
  turnId?: string;
  toolCallId?: string;
  parentToolCallId?: string;
  durationMs?: number;
  message?: string;
  error?: Record<string, unknown>;
  data?: unknown;
  suppressed?: number;
  truncated?: true;
}

export interface LogLimits {
  fileBytes: number;
  totalBytes: number;
  retentionDays: number;
  lineBytes: number;
  queueLines: number;
  burst: number;
  burstWindowMs: number;
  flushMs: number;
}

export interface RunMarker {
  run: string;
  pid: number;
  startedAt: string;
  version: string;
  channel: LogChannel;
}

export interface LogHealth {
  written: number;
  failures: number;
  dropped: number;
  suppressed: number;
  truncated: number;
  pending: number;
  lastFailure?: { at: number; code: string };
}

export interface SweepResult {
  removed: number;
  bytes: number;
  failed: number;
}

export const stableLimits: LogLimits = {
  fileBytes: 5 * 1024 * 1024,
  totalBytes: 50 * 1024 * 1024,
  retentionDays: 14,
  lineBytes: 16 * 1024,
  queueLines: 512,
  burst: 60,
  burstWindowMs: 10_000,
  flushMs: 250,
};

export const devLimits: LogLimits = {
  fileBytes: 10 * 1024 * 1024,
  totalBytes: 100 * 1024 * 1024,
  retentionDays: 7,
  lineBytes: 32 * 1024,
  queueLines: 1024,
  burst: 120,
  burstWindowMs: 10_000,
  flushMs: 200,
};

const levelRank: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  fatal: 4,
};

const DAY_MS = 24 * 60 * 60 * 1000;
const filePattern = /^dela-(\d{4})-(\d{2})-(\d{2})\.(\d{3})\.jsonl$/;
const RUN_MARKER_FILE = 'current-run.json';

export const isLogFile = (name: string): boolean => filePattern.test(name);

export function resolveLogChannel(isPackaged: boolean, env = process.env): LogChannel {
  const override = env.DELA_LOG_CHANNEL?.trim().toLowerCase();
  if (override === 'dev' || override === 'stable') return override;
  return isPackaged ? 'stable' : 'dev';
}

export function resolveLogLevel(channel: LogChannel, env = process.env): LogLevel {
  const override = env.DELA_LOG_LEVEL?.trim().toLowerCase();
  if (override && override in levelRank) return override as LogLevel;
  return channel === 'dev' ? 'debug' : 'info';
}

export function resolveCapturePayloads(channel: LogChannel, env = process.env): boolean {
  const flag = env.DELA_LOG_PAYLOADS?.trim().toLowerCase();
  return channel === 'dev' && (flag === '1' || flag === 'true');
}

export function resolveLogDirectory(home: string, channel: LogChannel): string {
  return join(home, '.dela', 'logs', channel);
}

function dateKey(now: number): string {
  const date = new Date(now);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function dateStartMs(name: string): number | undefined {
  const match = filePattern.exec(name);
  if (!match) return undefined;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
}

interface StoredFile {
  name: string;
  path: string;
  bytes: number;
}

function listLogFiles(directory: string, filter = isLogFile): StoredFile[] {
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return [];
  }
  const files: StoredFile[] = [];
  for (const name of names) {
    if (!filter(name)) continue;
    const path = join(directory, name);
    try {
      const info = statSync(path);
      if (info.isFile()) files.push({ name, path, bytes: info.size });
    } catch {
      // 文件可能在扫描期间被删或轮转，跳过即可。
    }
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

function fileBytesOf(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function endsWithNewline(path: string, bytes: number): boolean {
  if (!bytes) return true;
  const fd = openSync(path, 'r');
  try {
    const last = Buffer.alloc(1);
    readSync(fd, last, 0, 1, bytes - 1);
    return last[0] === 0x0a;
  } finally {
    closeSync(fd);
  }
}

function writeDurably(path: string, content: string): void {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const fd = openSync(temporary, 'wx', 0o600);
    try {
      writeFileSync(fd, content);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

function readMarker(path: string): RunMarker | undefined {
  let source: string;
  try {
    source = readFileSync(path, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    return undefined;
  }
  try {
    const value = JSON.parse(source) as Partial<RunMarker>;
    if (typeof value?.run !== 'string' || typeof value.channel !== 'string') return undefined;
    return {
      run: value.run.slice(0, 128),
      pid: typeof value.pid === 'number' ? value.pid : 0,
      startedAt: typeof value.startedAt === 'string' ? value.startedAt.slice(0, 64) : '',
      version: typeof value.version === 'string' ? value.version.slice(0, 64) : '',
      channel: value.channel === 'stable' ? 'stable' : 'dev',
    };
  } catch {
    return { run: 'unknown', pid: 0, startedAt: '', version: '', channel: 'dev' };
  }
}

export interface JsonlLoggerOptions {
  directory: string;
  channel: LogChannel;
  level: LogLevel;
  run?: string;
  limits?: Partial<LogLimits>;
  redactor?: Redactor;
  mirrorStdout?: boolean;
  now?: () => number;
  append?: (path: string, data: string) => void;
  stdout?: (line: string) => void;
}

export class JsonlLogger {
  readonly directory: string;
  readonly channel: LogChannel;
  readonly level: LogLevel;
  readonly run: string;
  private readonly limits: LogLimits;
  private readonly redactor: Redactor;
  private readonly mirrorStdout: boolean;
  private readonly now: () => number;
  private readonly append: (path: string, data: string) => void;
  private readonly stdout: (line: string) => void;
  private readonly markerPath: string;
  private readonly queue: string[] = [];
  private readonly bursts = new Map<string, { since: number; count: number; suppressed: number }>();
  private file: { path: string; day: string; index: number; bytes: number } | undefined;
  private timer: NodeJS.Timeout | undefined;
  private retryAt = 0;
  private backoff = 1000;
  private sequence = 0;
  private closed = false;
  private readonly stats: Omit<LogHealth, 'pending'> = {
    written: 0,
    failures: 0,
    dropped: 0,
    suppressed: 0,
    truncated: 0,
  };

  constructor(options: JsonlLoggerOptions) {
    this.directory = options.directory;
    this.channel = options.channel;
    this.level = options.level;
    this.run = options.run ?? randomUUID();
    this.limits = {
      ...(options.channel === 'dev' ? devLimits : stableLimits),
      ...options.limits,
    };
    this.redactor = options.redactor ?? new Redactor();
    this.mirrorStdout = options.mirrorStdout ?? false;
    this.now = options.now ?? Date.now;
    this.append =
      options.append ?? ((path, data) => appendFileSync(path, data, { mode: 0o600, flag: 'a' }));
    this.stdout = options.stdout ?? ((line) => process.stdout.write(line + '\n'));
    this.markerPath = join(this.directory, RUN_MARKER_FILE);
  }

  write(level: LogLevel, area: string, event: string, fields: LogFields = {}): boolean {
    if (this.closed || levelRank[level] < levelRank[this.level]) return false;
    try {
      const suppressed = this.admit(`${area}\0${event}`, level);
      if (suppressed === undefined) return false;
      const record = this.record(level, area, event, fields, suppressed);
      const line = this.serialize(record);
      if (this.mirrorStdout) {
        try {
          this.stdout(line);
        } catch {
          // 终端管道断开不能影响日志落盘。
        }
      }
      this.enqueue(line);
      if (levelRank[level] >= levelRank.error || this.queue.length >= this.limits.queueLines)
        return this.flush(level === 'fatal');
      this.schedule();
      return true;
    } catch {
      this.stats.dropped++;
      return false;
    }
  }

  health(): LogHealth {
    return { ...this.stats, pending: this.queue.length };
  }

  flush(durable = false): boolean {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.queue.length) return true;
    if (!durable && this.now() < this.retryAt) {
      this.trimQueue();
      this.schedule();
      return false;
    }
    try {
      this.drain();
    } catch (error) {
      if (this.recover(error)) {
        this.settle(durable);
        return true;
      }
      this.fail(error);
      return false;
    }
    this.settle(durable);
    return true;
  }

  sweep(): SweepResult {
    const result: SweepResult = { removed: 0, bytes: 0, failed: 0 };
    const current = this.file?.path;
    const files = listLogFiles(this.directory);
    const cutoff = this.now() - this.limits.retentionDays * DAY_MS;
    let total = files.reduce((sum, file) => sum + file.bytes, 0);
    for (const file of files) {
      if (file.path === current) continue;
      const expired = (dateStartMs(file.name) ?? 0) + DAY_MS <= cutoff;
      if (!expired && total <= this.limits.totalBytes) continue;
      try {
        unlinkSync(file.path);
        total -= file.bytes;
        result.removed++;
        result.bytes += file.bytes;
      } catch {
        result.failed++;
      }
    }
    return result;
  }

  markStart(version: string): RunMarker | undefined {
    let previous: RunMarker | undefined;
    try {
      previous = readMarker(this.markerPath);
      mkdirSync(this.directory, { recursive: true, mode: 0o700 });
      writeDurably(
        this.markerPath,
        JSON.stringify({
          run: this.run,
          pid: process.pid,
          startedAt: new Date(this.now()).toISOString(),
          version,
          channel: this.channel,
        } satisfies RunMarker),
      );
    } catch (error) {
      this.countFailure(error);
    }
    if (previous) this.write('warn', 'crash', 'unclean-exit', { data: { previous } });
    return previous;
  }

  markStop(): void {
    try {
      const current = readMarker(this.markerPath);
      if (current?.run === this.run) rmSync(this.markerPath, { force: true });
    } catch (error) {
      this.countFailure(error);
    }
  }

  close(): void {
    if (this.closed) return;
    this.reportSuppressed();
    this.flush(true);
    this.markStop();
    this.closed = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private admit(key: string, level: LogLevel): number | undefined {
    if (level === 'fatal') return 0;
    const now = this.now();
    const burst = this.bursts.get(key);
    if (!burst || now - burst.since >= this.limits.burstWindowMs) {
      if (this.bursts.size >= 256) this.bursts.clear();
      this.bursts.set(key, { since: now, count: 1, suppressed: 0 });
      return burst?.suppressed ?? 0;
    }
    burst.count++;
    if (burst.count <= this.limits.burst) return 0;
    burst.suppressed++;
    this.stats.suppressed++;
    return undefined;
  }

  private reportSuppressed(): void {
    let count = 0;
    for (const burst of this.bursts.values()) count += burst.suppressed;
    this.bursts.clear();
    if (count > 0)
      this.enqueue(this.serialize(this.record('warn', 'log', 'suppressed', {}, count)));
  }

  private record(
    level: LogLevel,
    area: string,
    event: string,
    fields: LogFields,
    suppressed: number,
  ): LogRecord {
    const { error, data, durationMs } = fields;
    return {
      at: new Date(this.now()).toISOString(),
      level,
      channel: this.channel,
      run: this.run,
      seq: ++this.sequence,
      pid: process.pid,
      process: fields.process ?? 'main',
      area,
      event,
      ...(fields.sessionId && { sessionId: clip(fields.sessionId, 128) }),
      ...(fields.turnId && { turnId: clip(fields.turnId, 128) }),
      ...(fields.toolCallId && { toolCallId: clip(fields.toolCallId, 128) }),
      ...(fields.parentToolCallId && { parentToolCallId: clip(fields.parentToolCallId, 128) }),
      ...(durationMs !== undefined &&
        Number.isFinite(durationMs) && { durationMs: Math.max(0, Math.round(durationMs)) }),
      ...(fields.message && { message: this.redactor.text(fields.message, 2048) }),
      ...(error !== undefined && { error: this.redactor.failure(error) }),
      ...(data && { data: this.redactor.value(data) }),
      ...(suppressed > 0 && { suppressed }),
    };
  }

  private serialize(record: LogRecord): string {
    const line = JSON.stringify(record);
    if (Buffer.byteLength(line) <= this.limits.lineBytes) return line;
    this.stats.truncated++;
    const { data: _data, error, message, ...rest } = record;
    const text = (value: unknown, limit: number) =>
      typeof value === 'string' ? clip(value, limit) : undefined;
    return JSON.stringify({
      ...rest,
      ...(message && { message: clip(message, 512) }),
      ...(error && {
        error: {
          name: text(error.name, 64),
          message: text(error.message, 256),
          code: error.code,
          status: error.status,
          stack: text(error.stack, 1024),
        },
      }),
      truncated: true,
    });
  }

  private enqueue(line: string): void {
    this.queue.push(line);
    this.trimQueue();
  }

  private trimQueue(): void {
    const excess = this.queue.length - this.limits.queueLines;
    if (excess <= 0) return;
    this.queue.splice(0, excess);
    this.stats.dropped += excess;
  }

  private schedule(): void {
    if (this.timer || this.closed) return;
    const wait = Math.max(this.limits.flushMs, this.retryAt - this.now());
    this.timer = setTimeout(() => this.flush(), wait);
    this.timer.unref();
  }

  private drain(): void {
    while (this.queue.length) {
      const target = this.target(Buffer.byteLength(this.queue[0]!) + 1);
      const room = this.limits.fileBytes - target.bytes;
      let count = 0;
      let bytes = 0;
      for (const line of this.queue) {
        const size = Buffer.byteLength(line) + 1;
        if (count && bytes + size > room) break;
        count++;
        bytes += size;
      }
      this.append(target.path, this.queue.slice(0, count).join('\n') + '\n');
      target.bytes += bytes;
      this.queue.splice(0, count);
      this.stats.written += count;
    }
  }

  private target(bytes: number) {
    const day = dateKey(this.now());
    if (this.file && this.file.day === day) {
      if (!this.file.bytes || this.file.bytes + bytes <= this.limits.fileBytes) return this.file;
      this.file = this.open(day, this.file.index + 1);
      this.sweep();
      return this.file;
    }
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const prefix = `dela-${day}.`;
    const latest = listLogFiles(
      this.directory,
      (name) => isLogFile(name) && name.startsWith(prefix),
    );
    const last = latest.at(-1);
    const index = last ? Number(filePattern.exec(last.name)![4]) : 0;
    this.file = this.open(
      day,
      last && last.bytes + bytes > this.limits.fileBytes ? index + 1 : index,
    );
    this.sweep();
    return this.file;
  }

  private open(day: string, index: number) {
    const bounded = Math.min(index, 999);
    const path = join(this.directory, `dela-${day}.${String(bounded).padStart(3, '0')}.jsonl`);
    let bytes = fileBytesOf(path);
    if (!endsWithNewline(path, bytes)) {
      this.append(path, '\n');
      bytes++;
    }
    return { path, day, index: bounded, bytes };
  }

  private recover(cause: unknown): boolean {
    this.file = undefined;
    const code = errorCode(cause);
    if (code !== 'ENOENT' && code !== 'ENOSPC' && code !== 'EDQUOT') return false;
    try {
      if (code !== 'ENOENT') this.releaseOldest();
      this.drain();
      return true;
    } catch {
      this.file = undefined;
      return false;
    }
  }

  private releaseOldest(): void {
    const files = listLogFiles(this.directory);
    for (const file of files.slice(0, Math.max(1, Math.floor(files.length / 4))))
      unlinkSync(file.path);
  }

  private fail(error: unknown): void {
    this.countFailure(error);
    this.retryAt = this.now() + this.backoff;
    this.backoff = Math.min(this.backoff * 2, 60_000);
    this.trimQueue();
    this.schedule();
  }

  private settle(durable: boolean): void {
    this.retryAt = 0;
    this.backoff = 1000;
    if (!durable || !this.file) return;
    try {
      const fd = openSync(this.file.path, 'r+');
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    } catch (error) {
      this.countFailure(error);
    }
  }

  private countFailure(error: unknown): void {
    this.stats.failures++;
    this.stats.lastFailure = { at: this.now(), code: errorCode(error) };
  }
}
