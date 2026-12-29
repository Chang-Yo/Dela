import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isDebugEnabled,
  isLogFile,
  JsonlLogger,
  previewPayload,
  resolveCapturePayloads,
  resolveLogChannel,
  resolveLogDirectory,
  resolveLogLevel,
  startObservability,
  stopObservability,
  type LogRecord,
} from '../index';

function readRecords(dir: string): LogRecord[] {
  return readdirSync(dir)
    .filter(isLogFile)
    .sort()
    .flatMap((name) =>
      readFileSync(join(dir, name), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as LogRecord),
    );
}

describe('channel and env resolution', () => {
  it('separates dev and stable defaults and honors env overrides', () => {
    expect(resolveLogChannel(false, {})).toBe('dev');
    expect(resolveLogChannel(true, {})).toBe('stable');
    expect(resolveLogChannel(true, { DELA_LOG_CHANNEL: 'dev' })).toBe('dev');
    expect(resolveLogLevel('dev', {})).toBe('debug');
    expect(resolveLogLevel('stable', {})).toBe('info');
    expect(resolveLogLevel('stable', { DELA_LOG_LEVEL: 'warn' })).toBe('warn');
    expect(resolveCapturePayloads('stable', { DELA_LOG_PAYLOADS: '1' })).toBe(false);
    expect(resolveCapturePayloads('dev', { DELA_LOG_PAYLOADS: '1' })).toBe(true);
    expect(resolveLogDirectory('/tmp/home', 'dev')).toBe(join('/tmp/home', '.dela', 'logs', 'dev'));
    expect(resolveLogDirectory('/tmp/home', 'stable')).toBe(
      join('/tmp/home', '.dela', 'logs', 'stable'),
    );
  });
});

describe('JsonlLogger', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dela-log-test-'));
  });

  afterEach(() => {
    stopObservability();
    rmSync(root, { recursive: true, force: true });
  });

  it('filters by level, rotates files by size, and truncates oversized lines', () => {
    const logger = new JsonlLogger({
      directory: root,
      channel: 'dev',
      level: 'info',
      limits: { fileBytes: 350, lineBytes: 420, flushMs: 5 },
      now: () => new Date(2026, 11, 28, 12, 0, 0).getTime(),
    });
    expect(logger.write('debug', 'test', 'ignored')).toBe(false);
    expect(logger.write('info', 'test', 'one', { data: { ok: true } })).toBe(true);
    expect(logger.write('info', 'test', 'two', { message: 'x'.repeat(2000) })).toBe(true);
    expect(logger.write('error', 'test', 'three', { data: { ok: false } })).toBe(true);
    logger.close();

    const files = readdirSync(root).filter(isLogFile).sort();
    expect(files.length).toBeGreaterThanOrEqual(2);
    expect(files[0]).toBe('dela-2026-12-28.000.jsonl');

    const records = readRecords(root);
    expect(records.some((r) => r.event === 'ignored')).toBe(false);
    expect(records.find((r) => r.event === 'two')?.truncated).toBe(true);
    expect(records.find((r) => r.event === 'three')?.level).toBe('error');
  });

  it('suppresses bursts and reports suppressed counts on flush/close', () => {
    let now = new Date(2026, 11, 28, 12, 0, 0).getTime();
    const logger = new JsonlLogger({
      directory: root,
      channel: 'stable',
      level: 'info',
      limits: { burst: 2, burstWindowMs: 10_000 },
      now: () => now,
    });
    for (let i = 0; i < 5; i++) logger.write('warn', 'net', 'retry');
    expect(logger.health().suppressed).toBe(3);
    now += 11_000;
    logger.write('warn', 'net', 'retry');
    logger.close();

    const records = readRecords(root);
    expect(records.find((r) => r.event === 'retry' && r.suppressed === 3)).toBeTruthy();
  });

  it('prunes expired and over-quota rotated files during sweep', () => {
    const now = new Date(2026, 11, 28, 12, 0, 0).getTime();
    writeFileSync(join(root, 'dela-2026-12-01.000.jsonl'), '{}\n');
    writeFileSync(join(root, 'dela-2026-12-26.000.jsonl'), 'a'.repeat(500));
    writeFileSync(join(root, 'dela-2026-12-27.000.jsonl'), 'b'.repeat(500));

    const logger = new JsonlLogger({
      directory: root,
      channel: 'stable',
      level: 'info',
      limits: { retentionDays: 14, totalBytes: 600 },
      now: () => now,
    });
    const swept = logger.sweep();
    expect(swept.removed).toBe(2);
    expect(readdirSync(root).filter(isLogFile)).toEqual(['dela-2026-12-27.000.jsonl']);
    logger.close();
  });

  it('detects unclean exit from lingering run marker and cleans marker on close', () => {
    const first = new JsonlLogger({ directory: root, channel: 'dev', level: 'info' });
    first.markStart('3.7.2');
    // 模拟崩溃：不调用 close。
    expect(readdirSync(root)).toContain('current-run.json');

    const second = new JsonlLogger({ directory: root, channel: 'dev', level: 'info' });
    const previous = second.markStart('3.7.2');
    expect(previous?.run).toBe(first.run);
    second.close();

    expect(readdirSync(root)).not.toContain('current-run.json');
    const records = readRecords(root);
    expect(records.some((r) => r.area === 'crash' && r.event === 'unclean-exit')).toBe(true);
  });

  it('tolerates append failures without throwing to callers', () => {
    const logger = new JsonlLogger({
      directory: root,
      channel: 'stable',
      level: 'info',
      append: () => {
        throw Object.assign(new Error('disk full'), { code: 'EIO' });
      },
    });
    expect(logger.write('error', 'app', 'boom')).toBe(false);
    expect(logger.health().failures).toBe(1);
    expect(logger.health().lastFailure?.code).toBe('EIO');
    logger.close();
  });
});

describe('startObservability runtime integration', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dela-obs-runtime-'));
  });

  afterEach(() => {
    stopObservability();
    rmSync(root, { recursive: true, force: true });
  });

  it('captures console.warn/error without recursion, restores console, and gates payload preview', () => {
    const origWarn = vi.fn();
    const origError = vi.fn();
    const fakeConsole = { warn: origWarn, error: origError };

    const runtime = startObservability({
      home: root,
      isPackaged: false,
      version: '3.7.2',
      env: { DELA_LOG_PAYLOADS: '1' },
      captureConsole: true,
      output: fakeConsole,
    });

    expect(isDebugEnabled()).toBe(true);
    expect(previewPayload({ apiKey: 'sk-1234567890abcdef', note: 'hi' })).toContain('[redacted]');

    fakeConsole.warn('heads up', { token: 'secret-token-value' });
    fakeConsole.error('boom', new Error('failed'));
    stopObservability();

    expect(fakeConsole.warn).toBe(origWarn);
    expect(fakeConsole.error).toBe(origError);
    expect(origWarn).toHaveBeenCalledTimes(1);
    expect(origError).toHaveBeenCalledTimes(1);

    const records = readRecords(runtime.directory);
    expect(records.some((r) => r.area === 'app' && r.event === 'start')).toBe(true);
    expect(records.some((r) => r.area === 'app' && r.event === 'stop')).toBe(true);
    expect(records.some((r) => r.area === 'console' && r.event === 'warn')).toBe(true);
    expect(records.some((r) => r.area === 'console' && r.event === 'error')).toBe(true);
    expect(JSON.stringify(records)).not.toContain('secret-token-value');
    expect(JSON.stringify(records)).not.toContain('sk-1234567890abcdef');
  });
});
