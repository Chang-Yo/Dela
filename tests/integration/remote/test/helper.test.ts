// helper 通道的状态机与任务接回：用本机 HTTP 假扮远端 helper，「隧道」是一个可以随时杀掉的子进程。
// 引导、上传、真隧道与真 helper 在 helper.remote.test.ts，由 pnpm test:remote 运行。
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => process.cwd() },
}));

import type { RemoteChannelState } from '@dela-agent/platform/protocol/remote';
import { sshErrorMessage } from '@dela-agent/platform/remote/transport';
import {
  closeHelper,
  helperSession,
  HelperUnavailableError,
  onHelperState,
  readyHelper,
  retryHelper,
  setConnectorForTesting,
} from '@dela-agent/platform/remote/helper';

const token = 'test-token-0123456789';

interface FakeTask {
  output: Buffer;
  exit: { state: string; code: number } | null;
  listeners: Set<() => void>;
  creates: number;
}

class FakeHelper {
  server: Server;
  port = 0;
  tasks = new Map<string, FakeTask>();
  streams = new Set<ServerResponse>();
  lists = 0;

  constructor() {
    this.server = createServer((request, response) => this.handle(request, response));
  }

  async start() {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  dropStreams() {
    for (const response of this.streams) response.destroy();
    this.streams.clear();
  }

  append(id: string, text: string) {
    const task = this.tasks.get(id)!;
    task.output = Buffer.concat([task.output, Buffer.from(text)]);
    for (const listener of task.listeners) listener();
  }

  finish(id: string, code: number) {
    const task = this.tasks.get(id)!;
    task.exit = { state: 'exited', code };
    for (const listener of task.listeners) listener();
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end();
      return;
    }
    const url = new URL(request.url!, 'http://x');
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    const json = (value: unknown) => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    if (url.pathname === '/v1/hello') return json({ protocol: 2, helperVersion: '0.3.0' });
    if (url.pathname === '/v1/heartbeat') return json({ ok: true });
    if (url.pathname === '/v1/fs/read') {
      response.writeHead(200, { 'Content-Length': 100 });
      response.write('partial');
      setImmediate(() => response.destroy());
      return;
    }
    if (url.pathname === '/v1/fs/list') {
      this.lists += 1;
      return json({ entries: [{ name: 'a.txt', directory: false, size: 1, modifiedAt: 0 }] });
    }
    if (url.pathname === '/v1/tasks' && request.method === 'POST') {
      const { id } = JSON.parse(body) as { id: string };
      let task = this.tasks.get(id);
      if (!task) {
        task = { output: Buffer.alloc(0), exit: null, listeners: new Set(), creates: 0 };
        this.tasks.set(id, task);
      }
      task.creates += 1;
      return json({ task: { id }, created: task.creates === 1 });
    }
    const stream = /^\/v1\/tasks\/([^/]+)\/stream$/.exec(url.pathname);
    if (stream) {
      const task = this.tasks.get(stream[1]!)!;
      let offset = Number(url.searchParams.get('offset') ?? 0);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.flushHeaders();
      this.streams.add(response);
      const pump = () => {
        if (offset < task.output.length) {
          const data = task.output.subarray(offset).toString('base64');
          response.write(`data: ${JSON.stringify({ type: 'output', offset, data })}\n\n`);
          offset = task.output.length;
        }
        if (task.exit) {
          response.end(`data: ${JSON.stringify({ type: 'exit', ...task.exit })}\n\n`);
          task.listeners.delete(pump);
          this.streams.delete(response);
        }
      };
      task.listeners.add(pump);
      response.on('close', () => task.listeners.delete(pump));
      pump();
      return;
    }
    response.writeHead(404).end('{}');
  }
}

function fakeTunnel(): ChildProcess {
  return spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
}

const target = { host: 'user@10.0.0.5', keyPath: null };
let helper: FakeHelper;
let tunnels: ChildProcess[];
let connects: number;
let failNext: string | null;

beforeEach(async () => {
  helper = new FakeHelper();
  await helper.start();
  tunnels = [];
  connects = 0;
  failNext = null;
  setConnectorForTesting(async () => {
    connects += 1;
    if (failNext) throw new Error(failNext);
    const tunnel = fakeTunnel();
    tunnels.push(tunnel);
    return { endpoint: { port: helper.port, token }, process: tunnel, home: '/home/u' };
  });
});

afterEach(async () => {
  closeHelper();
  setConnectorForTesting(null);
  for (const tunnel of tunnels) tunnel.kill();
  await new Promise<void>((resolve) => helper.server.close(() => resolve()));
  vi.useRealTimers();
});

function cutTunnel() {
  helper.dropStreams();
  tunnels.at(-1)!.kill();
}

const waitFor = async (check: () => boolean, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('等待超时');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

it('远端文件持续分块返回时，总耗时超过两分钟仍然一次读完', async () => {
  const session = await readyHelper(target);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const text = '123456789';
  let requests = 0;
  helper.server.removeAllListeners('request');
  helper.server.on('request', async (_request, response) => {
    if (++requests > 1) {
      response.writeHead(503).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    for (const chunk of text) {
      await vi.advanceTimersByTimeAsync(15_000);
      response.write(chunk);
    }
    response.end();
  });
  expect((await session.readFileRange('/slow', 0, text.length)).toString()).toBe(text);
  expect(requests).toBe(1);
});

it('文件响应中途断开时拒绝传输，不把半个文件当成成功', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dela-stream-test-'));
  try {
    await expect(
      helperSession(target).downloadFile('/file', join(directory, 'partial')),
    ).rejects.toThrow();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('通道状态机', () => {
  it('首次连接遇到暂时断网会退避重试并恢复', async () => {
    failNext = 'ssh: Connection reset by peer';
    const pending = readyHelper(target);
    await waitFor(() => connects === 1);
    failNext = null;
    expect(await (await pending).list('/p')).toHaveLength(1);
    expect(connects).toBe(2);
  });

  it.each([
    'Permission denied (publickey).',
    'Warning: Identity file C:/missing not accessible: No such file or directory.',
    'Host key verification failed.',
    'Could not resolve hostname missing-host: Name or service not known',
    'mkdir: cannot create directory /home/u/.dela/helper: Permission denied',
  ])('重连遇到配置或权限错误立即反馈：%s', async (stderr) => {
    await readyHelper(target);
    failNext = sshErrorMessage({ code: 255, stdout: Buffer.alloc(0), stderr });
    const states: RemoteChannelState[][] = [];
    const stop = onHelperState((snapshot) => states.push(snapshot));
    cutTunnel();
    await waitFor(() => states.at(-1)?.[0]?.state === 'unavailable');
    expect(connects).toBe(2);
    await expect(helperSession(target).list('/p')).rejects.toBeInstanceOf(HelperUnavailableError);
    stop();
  });
  it('会话对象跨重连不变，隧道断后请求排队等通道回来', async () => {
    const session = await readyHelper(target);
    expect(await session.list('/p')).toHaveLength(1);
    cutTunnel();
    // 隧道一断就发：请求可能撞上「还没察觉断开」或「正在重连」，两种都该等到新隧道而不是失败。
    expect(await helperSession(target).list('/p')).toHaveLength(1);
    await waitFor(() => connects === 2);
    expect(await session.list('/p')).toHaveLength(1);
    expect(helperSession(target)).toBe(session);
  });

  it('首次引导失败就判为不可用，带原因推给渲染端，调用直接报错', async () => {
    failNext = 'helper 启动失败（诊断：noexec）';
    const states: RemoteChannelState[][] = [];
    const stop = onHelperState((snapshot) => states.push(snapshot));
    await expect(readyHelper(target)).rejects.toBeInstanceOf(HelperUnavailableError);
    await expect(helperSession(target).list('/p')).rejects.toThrow('noexec');
    expect(states.at(-1)).toEqual([
      {
        destination: target.host,
        state: 'unavailable',
        reason: 'helper 启动失败（诊断：noexec）',
        since: expect.any(Number),
      },
    ]);
    expect(connects).toBe(1);
    stop();
  });

  it('手动重试不等自动重试的间隔，原因消失后恢复可用', async () => {
    failNext = '认证失败';
    await expect(readyHelper(target)).rejects.toBeInstanceOf(HelperUnavailableError);
    failNext = null;
    expect((await retryHelper(target)).state).toBe('ready');
    expect(await helperSession(target).list('/p')).toHaveLength(1);
    expect(connects).toBe(2);
  });
});

describe('任务接回', () => {
  it('隧道断在任务中途：重连后从断点续读，命令只创建一次', async () => {
    const session = await readyHelper(target);
    const chunks: string[] = [];
    const running = session.exec('make', {
      cwd: '/p',
      onData: (chunk) => chunks.push(chunk.toString()),
    });
    await waitFor(() => helper.tasks.size === 1);
    const id = [...helper.tasks.keys()][0]!;
    helper.append(id, 'first\n');
    await waitFor(() => chunks.join('') === 'first\n');

    cutTunnel();
    helper.append(id, 'second\n');
    await waitFor(() => connects === 2);
    helper.finish(id, 7);

    const result = await running;
    expect(chunks.join('')).toBe('first\nsecond\n');
    expect(result).toEqual({ code: 7, state: 'exited', lost: 0 });
    expect(helper.tasks.get(id)!.creates).toBe(1);
  });

  it('取消会显式告诉 helper，而不是只断开本地连接', async () => {
    const session = await readyHelper(target);
    const cancelled: string[] = [];
    const original = helper.server.listeners('request')[0] as (
      request: IncomingMessage,
      response: ServerResponse,
    ) => void;
    helper.server.removeAllListeners('request');
    helper.server.on('request', (request, response) => {
      const match = /^\/v1\/tasks\/([^/]+)\/cancel$/.exec(request.url ?? '');
      if (match) {
        cancelled.push(match[1]!);
        response.writeHead(200).end('{}');
        return;
      }
      original(request, response);
    });
    const controller = new AbortController();
    const running = session.exec('sleep 60', { cwd: '/p', signal: controller.signal });
    await waitFor(() => helper.tasks.size === 1);
    controller.abort();
    await expect(running).rejects.toThrow('aborted');
    await waitFor(() => cancelled.length === 1);
    expect(cancelled[0]).toBe([...helper.tasks.keys()][0]);
  });
});
