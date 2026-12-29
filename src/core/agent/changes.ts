// 轮次变更追踪（路线 A：工具钩子增量捕获）与工作区未提交改动审阅（git diff --numstat -M）。
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { createTwoFilesPatch } from 'diff';
import type { UncommittedChanges } from '../protocol/changes';
import type { FileChangeDetail, FileChangeSummary, TurnChanges } from '../protocol/agent';
import { diffStatOf, type DiffStat } from '../protocol/diff';
import { hostPorts } from '../ports';
import { remotePath } from '../remote/operations';
import {
  registerAgentHook,
  type AgentHook,
  type HookFileOps,
  type PostToolUseHookContext,
  type PreToolUseHookContext,
} from './hooks';
import { toolFilePath } from './session-path';

const execute = promisify(execFile);
const compress = promisify(gzip);
const decompress = promisify(gunzip);

const FILE_LIMIT = 10_000;
const HASH_BYTE_LIMIT = 16 * 1024 * 1024;
const TEXT_BYTE_LIMIT = 1024 * 1024;
const TEXT_BUDGET = 16 * 1024 * 1024;
const READ_BATCH = 32;
/** 限制 Myers 编辑距离，防止整文件重写在单次统计中阻塞主进程。 */
const MAX_DIFF_EDIT_LENGTH = 2000;
const WRITE_TOOLS = ['write', 'edit'] as const;
const excluded = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  '.next',
  '.nuxt',
  '.tools',
  '.build',
  'dist',
  'out',
  'target',
  'coverage',
]);

interface FileState {
  bytes: number;
  fingerprint: string;
  mode: number;
  text: string | null;
  note: string | null;
}

interface SavedChange {
  path: string;
  oldPath?: string;
  before: FileState | null;
  after: FileState | null;
  stat?: DiffStat | null;
  note?: string | null;
}

interface SavedTurn extends Omit<TurnChanges, 'files'> {
  files: SavedChange[];
}

interface TrackedTurnFile extends SavedChange {
  patch: string | null;
}

interface PendingToolSnapshot {
  path: string;
  target: string;
  state: FileState | null;
  warning?: string;
}

interface ActiveTurnTracker {
  sessionId: string;
  turnId: string;
  cwd: string;
  realCwd?: string;
  isRemote: boolean;
  startedAt: string;
  files: Map<string, TrackedTurnFile>;
  pending: Map<string, PendingToolSnapshot>;
  warnings: Set<string>;
  budget: { remaining: number };
}

const activeTurns = new Map<string, ActiveTurnTracker>();
const turnKey = (sessionId: string, turnId: string) => `${sessionId}:${turnId}`;

const slash = (path: string) => path.replaceAll('\\', '/');
const included = (path: string) => !path.split('/').some((part) => excluded.has(part));
const inside = (root: string, path: string) => {
  const part = relative(root, path);
  return (
    part !== '..' &&
    !part.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) &&
    !isAbsolute(part)
  );
};
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function countLines(text: string | null | undefined): number {
  if (!text) return 0;
  let lines = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lines++;
  return text.endsWith('\n') ? lines : lines + 1;
}

function normalizeRemoteRoot(cwd: string, mapToolPath?: (path: string) => string): string {
  const mapped = mapToolPath ? mapToolPath(cwd) : slash(cwd);
  return mapped.length > 1 ? mapped.replace(/\/+$/, '') || '/' : mapped;
}

async function command(cwd: string, executable: string, args: string[]) {
  return (
    await execute(executable, args, {
      cwd,
      encoding: 'buffer',
      timeout: 15_000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
    })
  ).stdout;
}

async function commandWithInput(
  cwd: string,
  executable: string,
  args: string[],
  input: string,
): Promise<Buffer> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(executable, args, {
      cwd,
      windowsHide: true,
      env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
    });
    const chunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) rejectPromise(error);
      else resolvePromise(Buffer.concat(chunks, total));
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`${executable} 执行超时`));
    }, 30_000);
    child.stdout.on('data', (chunk: Buffer) => {
      total += chunk.length;
      chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
    child.on('error', (error) => finish(error));
    child.on('close', (code) => {
      if (code === 0) finish();
      else finish(new Error(Buffer.concat(stderrChunks).toString('utf8').trim() || `exit ${code}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function parseLsTree(
  output: Buffer,
): Map<string, { mode: string; type: string; objectId: string }> {
  const entries = new Map<string, { mode: string; type: string; objectId: string }>();
  let offset = 0;
  while (offset < output.length) {
    const nul = output.indexOf(0, offset);
    const end = nul === -1 ? output.length : nul;
    if (end > offset) {
      const record = output.subarray(offset, end).toString('utf8');
      const tab = record.indexOf('\t');
      if (tab > 0) {
        const [mode, type, objectId] = record.slice(0, tab).split(' ');
        const path = record.slice(tab + 1);
        if (mode && type && objectId && path) entries.set(path, { mode, type, objectId });
      }
    }
    if (nul === -1) break;
    offset = nul + 1;
  }
  return entries;
}

async function readGitBlobSizes(cwd: string, objectIds: string[]): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  if (!objectIds.length) return sizes;
  const output = await commandWithInput(
    cwd,
    'git',
    ['cat-file', '--batch-check=%(objectname) %(objectsize)'],
    `${objectIds.join('\n')}\n`,
  );
  for (const line of output.toString('utf8').split(/\r?\n/)) {
    if (!line) continue;
    const space = line.indexOf(' ');
    if (space < 0) continue;
    const size = Number(line.slice(space + 1));
    if (Number.isFinite(size)) sizes.set(line.slice(0, space), size);
  }
  return sizes;
}

const CAT_FILE_BATCH_BYTES = 32 * 1024 * 1024;

async function readGitBlobs(
  cwd: string,
  objectIds: string[],
  sizes: Map<string, number>,
): Promise<Map<string, Buffer>> {
  const blobs = new Map<string, Buffer>();
  if (!objectIds.length) return blobs;
  let batch: string[] = [];
  let batchBytes = 0;
  const runBatch = async (ids: string[]) => {
    if (!ids.length) return;
    const output = await commandWithInput(
      cwd,
      'git',
      ['cat-file', '--batch'],
      `${ids.join('\n')}\n`,
    );
    let offset = 0;
    for (const expectedId of ids) {
      if (offset >= output.length) break;
      const nl = output.indexOf(10, offset);
      if (nl < 0) break;
      const header = output.subarray(offset, nl).toString('utf8');
      offset = nl + 1;
      if (header.endsWith(' missing')) continue;
      const parts = header.split(' ');
      const oid = parts[0] || expectedId;
      const size = Number(parts[2]);
      if (!Number.isFinite(size) || size < 0 || offset + size > output.length) break;
      blobs.set(oid, output.subarray(offset, offset + size));
      offset += size + 1;
    }
  };
  for (const id of objectIds) {
    const size = sizes.get(id) ?? 0;
    if (batch.length && batchBytes + size > CAT_FILE_BATCH_BYTES) {
      await runBatch(batch);
      batch = [];
      batchBytes = 0;
    }
    batch.push(id);
    batchBytes += size;
  }
  await runBatch(batch);
  return blobs;
}

async function repository(cwd: string): Promise<{ root: string | null; missing: boolean }> {
  await realpath(cwd);
  try {
    return {
      root: (await command(cwd, 'git', ['rev-parse', '--show-toplevel'])).toString('utf8').trim(),
      missing: false,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { root: null, missing: true };
    if (String((error as { stderr?: Buffer }).stderr).includes('not a git repository'))
      return { root: null, missing: false };
    throw error;
  }
}

function stateOf(bytes: Buffer, budget: { remaining: number }, mode = 0o644): FileState {
  const state: FileState = {
    bytes: bytes.length,
    fingerprint: createHash('sha256').update(bytes).digest('hex'),
    mode,
    text: null,
    note: null,
  };
  if (bytes.length > TEXT_BYTE_LIMIT) state.note = '文件超过 1 MiB，只提供变更标记';
  else {
    try {
      if (bytes.includes(0)) throw new Error('binary');
      state.text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      state.note = '二进制或非 UTF-8 文件，不提供文本 diff';
    }
  }
  return fitTextBudget(state, budget);
}

function fitTextBudget(state: FileState, budget: { remaining: number }): FileState {
  if (state.text === null) return state;
  if (budget.remaining < state.bytes)
    return { ...state, text: null, note: '本次文本快照超过 16 MiB 预算' };
  budget.remaining -= state.bytes;
  return state;
}

async function readLocalSnapshot(
  root: string,
  target: string,
  budget: { remaining: number },
): Promise<FileState | null> {
  if (!inside(root, target)) throw new Error('路径超出工作目录');
  try {
    const info = await lstat(target, { bigint: true });
    if (info.isSymbolicLink() || !inside(root, await realpath(target)))
      throw new Error('非普通文件或符号链接，不记录内容');
    if (!info.isFile()) return null;
    const mode = Number(info.mode & 0o777n);
    if (info.size > TEXT_BYTE_LIMIT) {
      return {
        bytes: Number(info.size),
        mode,
        fingerprint: `metadata:${info.size}:${info.mtimeNs}`,
        text: null,
        note: '文件超过 1 MiB，仅按大小与修改时间判断变化',
      };
    }
    return stateOf(await readFile(target), budget, mode);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function readRemoteSnapshot(
  remoteFiles: HookFileOps,
  target: string,
  budget: { remaining: number },
): Promise<FileState | null> {
  const info = await remoteFiles.stat(target);
  if (!info.exists || info.directory) return null;
  if (info.size > TEXT_BYTE_LIMIT) {
    return {
      bytes: info.size,
      mode: 0o644,
      fingerprint: `metadata:${info.size}:${info.modifiedAt}`,
      text: null,
      note: '文件超过 1 MiB，仅按大小与修改时间判断变化',
    };
  }
  return stateOf(await remoteFiles.readFile(target), budget, 0o644);
}

function computePatchAndStat(
  path: string,
  before: FileState | null,
  after: FileState | null,
  oldPath?: string,
): { patch: string | null; stat: DiffStat | null; note: string | null } {
  const textDiff = (!before || before.text !== null) && (!after || after.text !== null);
  const baseNote = before?.note ?? after?.note ?? null;
  if (!textDiff) return { patch: null, stat: null, note: baseNote };
  const patch =
    createTwoFilesPatch(
      before ? `a/${oldPath ?? path}` : '/dev/null',
      after ? `b/${path}` : '/dev/null',
      before?.text ?? '',
      after?.text ?? '',
      undefined,
      undefined,
      { context: 3, maxEditLength: MAX_DIFF_EDIT_LENGTH, timeout: 100 },
    ) ?? null;
  if (patch !== null) return { patch, stat: diffStatOf(patch), note: baseNote };
  return {
    patch: null,
    stat: { added: countLines(after?.text), deleted: countLines(before?.text) },
    note: baseNote ?? '差异超出精确比对上限，仍可读取前后文本',
  };
}

function fileSummary(file: SavedChange, includeStats = true): FileChangeSummary {
  const status = file.oldPath
    ? 'renamed'
    : !file.before
      ? 'added'
      : !file.after
        ? 'deleted'
        : 'modified';
  const textDiff =
    (!file.before || file.before.text !== null) && (!file.after || file.after.text !== null);
  return {
    path: file.path,
    ...(file.oldPath ? { oldPath: file.oldPath } : {}),
    status,
    beforeBytes: file.before?.bytes ?? null,
    afterBytes: file.after?.bytes ?? null,
    textDiff,
    ...(includeStats && file.stat !== undefined ? { stat: file.stat } : {}),
  };
}

function detail(file: SavedChange, gitPatch?: string): FileChangeDetail {
  const computed =
    gitPatch !== undefined
      ? {
          patch: gitPatch,
          stat: diffStatOf(gitPatch),
          note: file.note ?? file.before?.note ?? file.after?.note ?? null,
        }
      : computePatchAndStat(file.path, file.before, file.after, file.oldPath);
  return {
    ...fileSummary({ ...file, stat: computed.stat }, true),
    before: file.before?.text ?? null,
    after: file.after?.text ?? null,
    patch: computed.patch,
    note: computed.note,
  };
}

function buildTurnSummary(
  tracker: ActiveTurnTracker,
  runStatus: TurnChanges['runStatus'],
  finishedAt: string,
  includeStats = true,
): TurnChanges {
  const files = [...tracker.files.values()]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((file) => fileSummary(file, includeStats));
  const warnings = [...tracker.warnings];
  return {
    turnId: tracker.turnId,
    cwd: tracker.cwd,
    startedAt: tracker.startedAt,
    finishedAt,
    runStatus,
    state: warnings.length ? 'partial' : 'complete',
    warnings,
    files,
  };
}

function trackerForHook(
  ctx: PreToolUseHookContext | PostToolUseHookContext,
): ActiveTurnTracker | undefined {
  const sessionId = ctx.rootSessionId ?? ctx.sessionId;
  const turnId = ctx.rootTurnId ?? ctx.turnId;
  if (!sessionId || !turnId) return undefined;
  return activeTurns.get(turnKey(sessionId, turnId));
}

/** 解析目标所在目录的真实路径，兼容符号链接与 Windows 短路径，保留文件本身。 */
async function canonicalizeTargetParent(abs: string): Promise<string> {
  const parent = dirname(abs);
  if (parent === abs) return realpath(abs).catch(() => abs);
  let current = parent;
  const tail = [basename(abs)];
  for (;;) {
    try {
      const real = await realpath(current);
      return join(real, ...tail.reverse());
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return abs;
      const up = dirname(current);
      if (up === current) return abs;
      tail.push(basename(current));
      current = up;
    }
  }
}

async function resolveTrackedTarget(
  tracker: ActiveTurnTracker,
  ctx: PreToolUseHookContext | PostToolUseHookContext,
  rawPath: string,
): Promise<{ path: string; target: string } | null> {
  if (tracker.isRemote) {
    const mapPath = ctx.mapToolPath ?? remotePath;
    const root = normalizeRemoteRoot(tracker.cwd, mapPath);
    const target = toolFilePath(rawPath, ctx.cwd, mapPath);
    const rel = posix.relative(root, target);
    if (!rel || rel === '..' || rel.startsWith('../') || posix.isAbsolute(rel)) return null;
    if (!included(rel)) return null;
    return { path: rel, target };
  }
  const realCwd = (tracker.realCwd ??= await realpath(tracker.cwd));
  const realCtxCwd =
    ctx.cwd === tracker.cwd ? realCwd : await realpath(ctx.cwd).catch(() => resolve(ctx.cwd));
  const target = await canonicalizeTargetParent(resolve(realCtxCwd, rawPath));
  if (!inside(realCwd, target)) return null;
  const rel = slash(relative(realCwd, target));
  if (!rel || !included(rel)) return null;
  return { path: rel, target };
}

export function beginTurnTracking(input: {
  sessionId: string;
  turnId: string;
  cwd: string;
  isRemote: boolean;
  startedAt: string;
}): void {
  activeTurns.set(turnKey(input.sessionId, input.turnId), {
    sessionId: input.sessionId,
    turnId: input.turnId,
    cwd: input.cwd,
    isRemote: input.isRemote,
    startedAt: input.startedAt,
    files: new Map(),
    pending: new Map(),
    warnings: new Set(),
    budget: { remaining: TEXT_BUDGET },
  });
}

function changesRoot() {
  return join(hostPorts().paths.userData(), 'chat-changes');
}
function sessionDirectory(sessionId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw new Error('无效会话标识');
  return join(changesRoot(), sessionId);
}
function turnPath(sessionId: string, turnId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(turnId)) throw new Error('无效轮次标识');
  return join(sessionDirectory(sessionId), `${turnId}.json.gz`);
}
function turnMetaPath(sessionId: string, turnId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(turnId)) throw new Error('无效轮次标识');
  return join(sessionDirectory(sessionId), `${turnId}.meta.json`);
}

async function writeAtomic(path: string, content: Buffer | string) {
  const temporary = `${path}.tmp`;
  await writeFile(temporary, content);
  await rename(temporary, path);
}

/** 冻结当前轮次：持久化轻量 .meta.json（含预计算 stat）与变更全文 .json.gz。 */
export async function finishTurnTracking(
  sessionId: string,
  turnId: string,
  runStatus: TurnChanges['runStatus'],
): Promise<TurnChanges | null> {
  const key = turnKey(sessionId, turnId);
  const tracker = activeTurns.get(key);
  activeTurns.delete(key);
  if (!tracker) return null;

  const finishedAt = new Date().toISOString();
  const summary = buildTurnSummary(tracker, runStatus, finishedAt, true);
  const dir = sessionDirectory(sessionId);
  await mkdir(dir, { recursive: true });
  await writeAtomic(turnMetaPath(sessionId, turnId), JSON.stringify(summary));

  if (tracker.files.size > 0) {
    const saved: SavedTurn = {
      ...summary,
      files: [...tracker.files.values()]
        .sort((a, b) => a.path.localeCompare(b.path))
        .map(({ path, oldPath, before, after, stat, note }) => ({
          path,
          ...(oldPath ? { oldPath } : {}),
          before,
          after,
          stat,
          note,
        })),
    };
    await writeAtomic(turnPath(sessionId, turnId), await compress(JSON.stringify(saved)));
  }

  return summary;
}

/** 路线 A 内置钩子：在 write / edit 执行前后按单文件增量采集基线并在轮末冻结统计。 */
export const turnChangesHook: AgentHook = {
  id: 'builtin:turn-changes',
  priority: 50,
  tools: WRITE_TOOLS,
  turnStart(ctx) {
    if (ctx.kind === 'subagent') return;
    beginTurnTracking({
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      cwd: ctx.cwd,
      isRemote: ctx.isRemote,
      startedAt: ctx.startedAt,
    });
  },
  async preToolUse(ctx) {
    const tracker = trackerForHook(ctx);
    if (!tracker || typeof ctx.input.path !== 'string') return;
    const resolved = await resolveTrackedTarget(tracker, ctx, ctx.input.path);
    if (!resolved) return;
    const existing = tracker.files.get(resolved.path);
    if (existing) {
      tracker.pending.set(ctx.toolCallId, {
        path: resolved.path,
        target: resolved.target,
        state: existing.before,
      });
      return;
    }
    try {
      const before = tracker.isRemote
        ? ctx.remoteFiles
          ? await readRemoteSnapshot(ctx.remoteFiles, resolved.target, tracker.budget)
          : null
        : await readLocalSnapshot(tracker.realCwd!, resolved.target, tracker.budget);
      if (before?.note) tracker.warnings.add(before.note);
      tracker.pending.set(ctx.toolCallId, {
        path: resolved.path,
        target: resolved.target,
        state: before,
      });
    } catch (error) {
      tracker.pending.set(ctx.toolCallId, {
        path: resolved.path,
        target: resolved.target,
        state: null,
        warning: `${resolved.path}: ${errorText(error)}`,
      });
    }
  },
  async postToolUse(ctx) {
    const tracker = trackerForHook(ctx);
    if (!tracker) return;
    const pending = tracker.pending.get(ctx.toolCallId);
    tracker.pending.delete(ctx.toolCallId);
    if (ctx.isError) return;
    let path = pending?.path;
    let target = pending?.target;
    if (!path || !target) {
      if (typeof ctx.input.path !== 'string') return;
      const resolved = await resolveTrackedTarget(tracker, ctx, ctx.input.path);
      if (!resolved) return;
      path = resolved.path;
      target = resolved.target;
    }
    if (pending?.warning) {
      tracker.warnings.add(pending.warning);
      return;
    }
    let after: FileState | null;
    try {
      if (tracker.isRemote) {
        if (ctx.toolName === 'write' && typeof ctx.input.content === 'string') {
          after = stateOf(Buffer.from(ctx.input.content, 'utf8'), tracker.budget, 0o644);
        } else if (ctx.remoteFiles) {
          after = await readRemoteSnapshot(ctx.remoteFiles, target, tracker.budget);
        } else {
          tracker.warnings.add(`${path}: 远端文件读取不可用`);
          return;
        }
      } else {
        tracker.realCwd ??= await realpath(tracker.cwd);
        after = await readLocalSnapshot(tracker.realCwd, target, tracker.budget);
      }
      if (after?.note) tracker.warnings.add(after.note);
    } catch (error) {
      tracker.warnings.add(`${path}: ${errorText(error)}`);
      return;
    }
    const existing = tracker.files.get(path);
    const before = existing ? existing.before : (pending?.state ?? null);
    if (before?.fingerprint === after?.fingerprint && before?.mode === after?.mode) {
      tracker.files.delete(path);
    } else {
      const { patch, stat, note } = computePatchAndStat(path, before, after);
      if (note) tracker.warnings.add(note);
      tracker.files.set(path, { path, before, after, patch, stat, note });
    }
  },
};

registerAgentHook(turnChangesHook);

async function loadTurn(sessionId: string, turnId: string): Promise<SavedTurn | null> {
  try {
    return JSON.parse(
      (
        await decompress(await readFile(turnPath(sessionId, turnId)), {
          maxOutputLength: 256 * 1024 * 1024,
        })
      ).toString('utf8'),
    ) as SavedTurn;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function loadTurnMeta(sessionId: string, turnId: string): Promise<TurnChanges | null> {
  try {
    return JSON.parse(await readFile(turnMetaPath(sessionId, turnId), 'utf8')) as TurnChanges;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function stripStats(turn: TurnChanges): TurnChanges {
  return {
    ...turn,
    files: turn.files.map(({ stat: _stat, ...rest }) => rest),
  };
}

export async function readTurnChanges(
  sessionId: string,
  turnId: string,
  includeStats = false,
): Promise<TurnChanges | null> {
  const meta = await loadTurnMeta(sessionId, turnId);
  if (meta) return includeStats ? meta : stripStats(meta);

  // 旧版只保存压缩快照。按需恢复摘要，逐文件统计时让出主进程。
  const saved = await loadTurn(sessionId, turnId);
  if (!saved) return null;
  const files: FileChangeSummary[] = [];
  for (const file of saved.files) {
    const summary = fileSummary(file, false);
    if (includeStats) {
      summary.stat = detail(file).stat;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    files.push(summary);
  }
  return { ...saved, files };
}

export async function listTurnChanges(sessionId: string): Promise<TurnChanges[]> {
  let names: string[];
  try {
    names = await readdir(sessionDirectory(sessionId));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const ids = new Set<string>();
  for (const name of names) {
    const match = /^([0-9a-f-]{36})\.(?:meta\.json|json\.gz)$/i.exec(name);
    if (match?.[1]) ids.add(match[1]);
  }
  const turns: TurnChanges[] = [];
  for (const id of ids) {
    const turn = await readTurnChanges(sessionId, id);
    if (turn) turns.push(turn);
  }
  return turns.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export async function readTurnFileChange(
  sessionId: string,
  turnId: string,
  path: string,
): Promise<FileChangeDetail> {
  const file = (await loadTurn(sessionId, turnId))?.files.find((item) => item.path === path);
  if (!file) throw new Error('本轮没有此文件的变更记录');
  return detail(file);
}

export async function deleteTurnChanges(sessionId: string): Promise<void> {
  for (const [key, tracker] of activeTurns) {
    if (tracker.sessionId === sessionId) activeTurns.delete(key);
  }
  await rm(sessionDirectory(sessionId), { recursive: true, force: true });
}

interface ParsedStatusEntry {
  status: FileChangeSummary['status'];
  path: string;
  oldPath?: string;
}

function parseNameStatusZ(output: Buffer): Map<string, ParsedStatusEntry> {
  const entries = new Map<string, ParsedStatusEntry>();
  const tokens = output.toString('utf8').split('\0');
  let i = 0;
  while (i < tokens.length) {
    const code = tokens[i++];
    if (!code) continue;
    if (code.startsWith('R') || code.startsWith('C')) {
      const oldPath = tokens[i++];
      const newPath = tokens[i++];
      if (oldPath && newPath) {
        entries.set(slash(newPath), {
          status: code.startsWith('R') ? 'renamed' : 'added',
          path: slash(newPath),
          ...(code.startsWith('R') ? { oldPath: slash(oldPath) } : {}),
        });
      }
    } else {
      const filePath = tokens[i++];
      if (!filePath) continue;
      const status: FileChangeSummary['status'] =
        code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified';
      entries.set(slash(filePath), { status, path: slash(filePath) });
    }
  }
  return entries;
}

interface ParsedNumstatEntry {
  path: string;
  oldPath?: string;
  textDiff: boolean;
  stat: DiffStat | null;
}

function parseNumstatZ(output: Buffer): Map<string, ParsedNumstatEntry> {
  const entries = new Map<string, ParsedNumstatEntry>();
  const tokens = output.toString('utf8').split('\0');
  let i = 0;
  while (i < tokens.length) {
    const head = tokens[i++];
    if (!head) continue;
    const firstTab = head.indexOf('\t');
    const secondTab = firstTab >= 0 ? head.indexOf('\t', firstTab + 1) : -1;
    if (firstTab < 0 || secondTab < 0) continue;
    const addedRaw = head.slice(0, firstTab);
    const deletedRaw = head.slice(firstTab + 1, secondTab);
    const inlinePath = head.slice(secondTab + 1);
    const binary = addedRaw === '-' || deletedRaw === '-';
    const stat: DiffStat | null = binary
      ? null
      : { added: Number(addedRaw) || 0, deleted: Number(deletedRaw) || 0 };
    if (inlinePath === '') {
      // git diff -M -z --numstat 对重命名项以空路径后接 oldPath\0newPath\0 编码。
      const oldPath = tokens[i++];
      const newPath = tokens[i++];
      if (oldPath && newPath) {
        entries.set(slash(newPath), {
          path: slash(newPath),
          oldPath: slash(oldPath),
          textDiff: !binary,
          stat,
        });
      }
    } else {
      entries.set(slash(inlinePath), {
        path: slash(inlinePath),
        textDiff: !binary,
        stat,
      });
    }
  }
  return entries;
}

async function resolveGitHead(cwd: string): Promise<string | null> {
  try {
    return (await command(cwd, 'git', ['rev-parse', '--verify', 'HEAD'])).toString('utf8').trim();
  } catch {
    await command(cwd, 'git', ['symbolic-ref', 'HEAD']);
    return null;
  }
}

/** 列表阶段只跑 git diff --numstat/-M 与未跟踪扫描，不把所有改动文件的全文读入内存。 */
export async function readUncommittedChanges(cwd: string): Promise<UncommittedChanges> {
  cwd = await realpath(cwd);
  const repo = await repository(cwd);
  const summary: UncommittedChanges = {
    available: !!repo.root,
    reason: repo.root ? null : repo.missing ? 'git-unavailable' : 'not-git',
    cwd,
    repositoryRoot: repo.root,
    head: null,
    warnings: [],
    files: [],
  };
  if (!repo.root) return summary;

  summary.head = await resolveGitHead(cwd);
  const warnings = new Set<string>();
  const byPath = new Map<string, FileChangeSummary>();

  if (summary.head) {
    const [statusOut, numstatOut, untrackedOut] = await Promise.all([
      command(cwd, 'git', [
        'diff',
        '--relative',
        '--no-ext-diff',
        '--no-textconv',
        '-M',
        '-z',
        '--name-status',
        summary.head,
        '--',
        '.',
      ]),
      command(cwd, 'git', [
        'diff',
        '--relative',
        '--no-ext-diff',
        '--no-textconv',
        '-M',
        '-z',
        '--numstat',
        summary.head,
        '--',
        '.',
      ]),
      command(cwd, 'git', ['ls-files', '--others', '--exclude-standard', '-z', '--', '.']),
    ]);
    const statuses = parseNameStatusZ(statusOut);
    const numstats = parseNumstatZ(numstatOut);
    for (const [path, info] of statuses) {
      if (!included(path)) continue;
      if (!inside(cwd, resolve(cwd, path))) {
        warnings.add(`${path}: Git 路径超出工作目录`);
        continue;
      }
      const statInfo = numstats.get(path);
      const oldPath = info.oldPath ?? statInfo?.oldPath;
      byPath.set(path, {
        path,
        ...(oldPath ? { oldPath } : {}),
        status: info.status,
        beforeBytes: null,
        afterBytes: null,
        textDiff: statInfo ? statInfo.textDiff : true,
        stat: statInfo ? statInfo.stat : null,
      });
    }
    const untracked = untrackedOut
      .toString('utf8')
      .split('\0')
      .filter(Boolean)
      .map(slash)
      .filter((path) => included(path) && !byPath.has(path));
    await appendUntrackedSummaries(cwd, untracked, byPath, warnings);
  } else {
    const listed = (
      await command(cwd, 'git', [
        'ls-files',
        '--cached',
        '--others',
        '--exclude-standard',
        '-z',
        '--',
        '.',
      ])
    )
      .toString('utf8')
      .split('\0')
      .filter(Boolean)
      .map(slash)
      .filter(included);
    await appendUntrackedSummaries(cwd, listed, byPath, warnings);
  }

  const all = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
  if (all.length > FILE_LIMIT) warnings.add('变更超过 10,000 个文件，列表不完整');
  summary.warnings = [...warnings];
  summary.files = all.slice(0, FILE_LIMIT);
  return summary;
}

async function appendUntrackedSummaries(
  cwd: string,
  paths: string[],
  byPath: Map<string, FileChangeSummary>,
  warnings: Set<string>,
) {
  const unique = [...new Set(paths)].sort();
  if (unique.length > FILE_LIMIT) warnings.add('变更超过 10,000 个文件，列表不完整');
  const limited = unique.slice(0, FILE_LIMIT);
  const budget = { remaining: TEXT_BUDGET };
  for (let start = 0; start < limited.length; start += READ_BATCH) {
    const batch = limited.slice(start, start + READ_BATCH);
    const results = await Promise.allSettled(
      batch.map((path) => readLocalSnapshot(cwd, resolve(cwd, path), budget)),
    );
    batch.forEach((path, index) => {
      const outcome = results[index]!;
      if (outcome.status === 'rejected') {
        warnings.add(`${path}: ${errorText(outcome.reason)}`);
        return;
      }
      const state = outcome.value;
      if (!state) return;
      const textDiff = state.text !== null;
      byPath.set(path, {
        path,
        status: 'added',
        beforeBytes: null,
        afterBytes: state.bytes,
        textDiff,
        stat: textDiff ? { added: countLines(state.text), deleted: 0 } : null,
      });
    });
  }
}

async function readHeadBlob(
  repoRoot: string,
  cwd: string,
  head: string,
  relPath: string,
  budget: { remaining: number },
): Promise<FileState | null> {
  const gitPath = slash(relative(repoRoot, resolve(cwd, relPath)));
  const entries = parseLsTree(
    await command(repoRoot, 'git', ['ls-tree', '-z', head, '--', `:(literal)${gitPath}`]),
  );
  const entry = entries.get(gitPath);
  if (!entry) return null;
  if (entry.type !== 'blob' || entry.mode === '120000')
    throw new Error('符号链接或子模块暂不提供 diff');
  const sizes = await readGitBlobSizes(cwd, [entry.objectId]);
  const size = sizes.get(entry.objectId) ?? 0;
  let state: FileState;
  if (size > HASH_BYTE_LIMIT) {
    state = {
      bytes: size,
      mode: 0,
      fingerprint: `git:${entry.objectId}`,
      text: null,
      note: '文件超过 16 MiB，不提供文本 diff',
    };
  } else {
    const blobs = await readGitBlobs(cwd, [entry.objectId], sizes);
    const raw = blobs.get(entry.objectId);
    if (!raw) throw new Error('无法读取基线内容');
    state = stateOf(raw, budget);
  }
  state.mode = entry.mode === '100755' ? 0o755 : 0o644;
  return state;
}

export async function readUncommittedFileChange(
  cwd: string,
  path: string,
  oldPath?: string,
): Promise<FileChangeDetail> {
  cwd = await realpath(cwd);
  const target = resolve(cwd, path);
  if (!inside(cwd, target) || target === cwd) throw new Error('文件路径超出工作目录或指向目录');
  const relPath = slash(relative(cwd, target));
  if (!included(relPath)) throw new Error('此文件不在审阅范围内');

  let relOldPath: string | undefined;
  if (oldPath !== undefined) {
    const oldTarget = resolve(cwd, oldPath);
    if (!inside(cwd, oldTarget) || oldTarget === cwd)
      throw new Error('原文件路径超出工作目录或指向目录');
    relOldPath = slash(relative(cwd, oldTarget));
    if (!included(relOldPath)) throw new Error('此文件不在审阅范围内');
  }

  const repo = await repository(cwd);
  if (!repo.root) throw new Error('此目录不是 Git 仓库');
  const head = await resolveGitHead(cwd);
  const oldBudget = { remaining: TEXT_BUDGET };
  const newBudget = { remaining: TEXT_BUDGET };

  const after = await readLocalSnapshot(cwd, target, newBudget);
  if (after) after.mode = after.mode & 0o111 ? 0o755 : 0o644;
  const before = head
    ? await readHeadBlob(repo.root, cwd, head, relOldPath ?? relPath, oldBudget)
    : null;
  if (process.platform === 'win32' && after && before) after.mode = before.mode;

  if (!relOldPath && before?.fingerprint === after?.fingerprint && before?.mode === after?.mode)
    throw new Error('此文件当前没有未提交改动');

  const change: SavedChange = {
    path: relPath,
    ...(relOldPath ? { oldPath: relOldPath } : {}),
    before,
    after,
  };
  if (head && before && fileSummary(change, false).textDiff) {
    // Git 对已跟踪文件按仓库属性比较，避免把工作树 CRLF 与 blob LF 当作整文件替换。
    const pathspecs = relOldPath
      ? [`--`, `:(literal)${relOldPath}`, `:(literal)${relPath}`]
      : [`--`, `:(literal)${relPath}`];
    const patch = (
      await command(cwd, 'git', [
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        relOldPath ? '-M' : '--no-renames',
        '--no-color',
        '--unified=3',
        head,
        ...pathspecs,
      ])
    ).toString('utf8');
    return detail(change, patch);
  }
  return detail(change);
}

/** 顶层探测：只判断会话目录能否做未提交改动审阅，不做文件扫描。 */
export async function probeUncommitted(
  cwd: string,
): Promise<{ available: boolean; reason: 'not-git' | 'git-unavailable' | null }> {
  const repo = await repository(cwd);
  return {
    available: !!repo.root,
    reason: repo.root ? null : repo.missing ? 'git-unavailable' : 'not-git',
  };
}
