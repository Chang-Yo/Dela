import { app } from 'electron';
import { spawn, type IPty } from 'node-pty';
import { lstatSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, join } from 'node:path';
import { emit } from '../../../core/ports';
import { locateSsh, shellQuote } from '../../../core/remote/transport';
import { remoteById } from '../../remotes';
import { projectLocation } from '../../workspace';
import { terminalContract, type TerminalSession } from '../contract';

const SSH_CONNECT_TIMEOUT_SECONDS = 10;

function systemShell(): { file: string; args: string[]; title: string } {
  if (process.platform === 'win32') {
    const pwsh = [
      ...(process.env.PATH ?? '').split(';').filter(Boolean),
      join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7'),
    ]
      .map((directory) => join(directory, 'pwsh.exe'))
      // 商店版 pwsh 是应用执行别名，existsSync 认不出，lstat 能认出。
      .find((path) => lstatSync(path, { throwIfNoEntry: false }));
    const windowsPowerShell = join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    return { file: pwsh ?? windowsPowerShell, args: ['-NoLogo'], title: 'PowerShell' };
  }
  // 终端用登录 shell；Agent 在 Mac 用 /bin/bash、不跑登录 shell，
  // 只写在 Zsh 初始化里的 SDK 环境，终端可见、Agent 不一定可见。
  const file = userInfo().shell || '/bin/zsh';
  return { file, args: ['-l'], title: basename(file) };
}

// 重挂载时回放最近输出；每个终端最多保留约 100 万字符，按分片队列维护避免每次输出全量拷贝。
const BUFFER_LIMIT = 1024 * 1024;
const MAX_CHUNK_CHARS = 64 * 1024;
const HIGH_WATERMARK = 256 * 1024;
const LOW_WATERMARK = 64 * 1024;
const ACK_WATCHDOG_MS = 500;

interface OutputRing {
  chunks: string[];
  head: number;
  length: number;
}

function pushRing(ring: OutputRing, chunk: string): void {
  if (!chunk) return;
  if (chunk.length >= BUFFER_LIMIT) {
    ring.chunks = [chunk.slice(-BUFFER_LIMIT)];
    ring.head = 0;
    ring.length = ring.chunks[0]!.length;
    return;
  }
  ring.chunks.push(chunk);
  ring.length += chunk.length;
  while (ring.length > BUFFER_LIMIT && ring.head < ring.chunks.length) {
    const first = ring.chunks[ring.head]!;
    const excess = ring.length - BUFFER_LIMIT;
    if (first.length <= excess) {
      ring.length -= first.length;
      ring.head += 1;
    } else {
      ring.chunks[ring.head] = first.slice(excess);
      ring.length -= excess;
    }
  }
  if (ring.head > 64 && ring.head * 2 >= ring.chunks.length) {
    ring.chunks = ring.chunks.slice(ring.head);
    ring.head = 0;
  }
}

function joinRing(ring: OutputRing): string {
  if (ring.head > 0) {
    ring.chunks = ring.chunks.slice(ring.head);
    ring.head = 0;
  }
  return ring.chunks.join('');
}

interface SessionEntry {
  id: string;
  projectId: string;
  pty: IPty;
  title: string;
  ring: OutputRing;
  sequence: number;
  exitCode: number | null;
  cols: number;
  rows: number;
  ack: (bytes: number) => void;
  cleanup: () => void;
}

const sessions = new Map<string, SessionEntry>();

function session(id: string) {
  const found = sessions.get(id);
  if (!found) throw new Error('终端会话不存在');
  return found;
}

function snapshotOf(item: SessionEntry): TerminalSession {
  return {
    id: item.id,
    title: item.title,
    buffer: joinRing(item.ring),
    sequence: item.sequence,
    exitCode: item.exitCode,
  };
}

export function listTerminals(projectId: string): TerminalSession[] {
  projectLocation(projectId);
  return [...sessions.values()].filter((item) => item.projectId === projectId).map(snapshotOf);
}

export function createTerminal(projectId: string, id: string): TerminalSession {
  const location = projectLocation(projectId);
  if (sessions.has(id)) throw new Error('终端会话已存在');
  let pty: IPty;
  let title: string;
  if (location.kind === 'remote') {
    // 不加 BatchMode：交互终端可以让 ssh 自己问密码或询问主机指纹。
    const connection = remoteById(location.remoteId);
    const sshArgs = [
      '-tt',
      '-o',
      `ConnectTimeout=${SSH_CONNECT_TIMEOUT_SECONDS}`,
      ...(connection.port ? ['-p', String(connection.port)] : []),
      ...(connection.keyPath ? ['-i', connection.keyPath] : []),
      connection.host,
      `cd ${shellQuote(location.path)} && exec bash -li`,
    ];
    pty = spawn(locateSsh(), sshArgs, {
      name: 'xterm-256color',
      cwd: app.getPath('home'),
      cols: 80,
      rows: 24,
      ...(process.platform === 'win32' ? { useConptyDll: true } : {}),
      env: { ...process.env, TERM: 'xterm-256color' },
    });
    title = connection.label;
  } else {
    const shell = systemShell();
    pty = spawn(shell.file, shell.args, {
      name: 'xterm-256color',
      cwd: location.path,
      cols: 80,
      rows: 24,
      ...(process.platform === 'win32' ? { useConptyDll: true } : {}),
      env: { ...process.env, TERM: 'xterm-256color' },
    });
    title = shell.title;
  }
  let pendingData = '';
  let unackedBytes = 0;
  let paused = false;
  let dataFlushTimer: ReturnType<typeof setTimeout> | undefined;
  let ackWatchdog: ReturnType<typeof setTimeout> | undefined;

  const clearTimers = () => {
    if (dataFlushTimer !== undefined) {
      clearTimeout(dataFlushTimer);
      dataFlushTimer = undefined;
    }
    if (ackWatchdog !== undefined) {
      clearTimeout(ackWatchdog);
      ackWatchdog = undefined;
    }
  };
  const resumeIfReady = () => {
    if (!paused || pendingData.length + unackedBytes >= LOW_WATERMARK) return;
    paused = false;
    if (ackWatchdog !== undefined) {
      clearTimeout(ackWatchdog);
      ackWatchdog = undefined;
    }
    pty.resume?.();
  };
  const pauseIfFull = () => {
    if (paused || pendingData.length + unackedBytes < HIGH_WATERMARK) return;
    paused = true;
    pty.pause?.();
    // 标签隐藏时没有渲染端消费回执，超时后自动恢复，避免后台构建进程被写阻塞。
    ackWatchdog = setTimeout(() => {
      ackWatchdog = undefined;
      unackedBytes = 0;
      resumeIfReady();
    }, ACK_WATCHDOG_MS);
  };
  const current: SessionEntry = {
    id,
    projectId,
    pty,
    title,
    ring: { chunks: [], head: 0, length: 0 },
    sequence: 0,
    exitCode: null,
    cols: 80,
    rows: 24,
    ack: (bytes) => {
      unackedBytes = Math.max(0, unackedBytes - bytes);
      resumeIfReady();
    },
    cleanup: clearTimers,
  };
  sessions.set(id, current);
  const live = () => sessions.get(id) === current;
  // ConPTY 高吞吐时按 8ms 与单批上限分片推送，并用背压防止打爆渲染端。
  const flushData = (drainAll = false) => {
    dataFlushTimer = undefined;
    if (!pendingData) return;
    const data =
      drainAll || pendingData.length <= MAX_CHUNK_CHARS
        ? pendingData
        : pendingData.slice(0, MAX_CHUNK_CHARS);
    pendingData = data.length === pendingData.length ? '' : pendingData.slice(data.length);
    pushRing(current.ring, data);
    const sequence = ++current.sequence;
    unackedBytes += data.length;
    if (live()) emit(terminalContract, 'event', { type: 'data', projectId, id, sequence, data });
    if (pendingData) dataFlushTimer = setTimeout(() => flushData(false), 8);
    pauseIfFull();
    resumeIfReady();
  };
  pty.onData((data) => {
    pendingData += data;
    pauseIfFull();
    if (dataFlushTimer === undefined) dataFlushTimer = setTimeout(() => flushData(false), 8);
  });
  pty.onExit(({ exitCode }) => {
    clearTimers();
    if (pendingData) flushData(true);
    current.exitCode = exitCode;
    const sequence = ++current.sequence;
    if (live())
      emit(terminalContract, 'event', { type: 'exit', projectId, id, sequence, exitCode });
  });
  return snapshotOf(current);
}

export function writeTerminal(id: string, data: string): void {
  const current = session(id);
  if (current.exitCode !== null) throw new Error('终端进程已结束');
  current.pty.write(data);
}

export function ackTerminal(id: string, bytes: number): void {
  sessions.get(id)?.ack(bytes);
}

export function resizeTerminal(id: string, cols: number, rows: number): void {
  const current = session(id);
  if (current.exitCode !== null) return;
  if (current.cols === cols && current.rows === rows) return;
  current.cols = cols;
  current.rows = rows;
  current.pty.resize(cols, rows);
}

function closeSession(id: string) {
  const current = sessions.get(id);
  if (!current) return;
  sessions.delete(id);
  current.cleanup();
  if (current.exitCode === null) current.pty.kill();
}

export function closeTerminal(id: string): void {
  closeSession(id);
}

export function closeAllTerminals(): void {
  for (const id of sessions.keys()) closeSession(id);
}
