#!/usr/bin/env node
import { once } from 'node:events';
import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { startHarness } from './index';
import { usableLlmProviders } from '../agent/providers';
import { createRunCodeTool } from '../harness/ptc/run-code-tool';
import { workspaceChatSchema } from '@dela/platform/protocol/agent';

// 在安装暂存区验证原生库与真正的工具执行环境，不能在用户数据库上试运行。
async function selfTest(data: string) {
  const runtime = await startHarness({ data, offline: true });
  try {
    const code = createRunCodeTool({ inlineTools: [], getLiveTools: async () => [] });
    const result = await code.execute(
      'check',
      { code: 'return 42' },
      undefined,
      undefined,
      undefined!,
    );
    const first = result.content[0];
    if (first?.type !== 'text' || first.text !== '42') throw new Error('QuickJS 自检失败');
  } finally {
    await runtime.close();
  }
}

const request = z.object({
  id: z.number().int().positive(),
  method: z.enum([
    'handshake',
    'list-sessions',
    'create-session',
    'open-session',
    'ask',
    'cancel-run',
  ]),
  input: z.record(z.string(), z.unknown()),
});

function send(socket: Socket, message: unknown) {
  if (!socket.writable) return;
  // 容量落后的订阅者可以重新读取快照，不能让它堵住所有任务。
  if (socket.writableLength > 8 * 1024 * 1024) socket.destroy();
  else socket.write(JSON.stringify(message) + '\n');
}

async function serve(data: string, project: string, path: string) {
  const projectPath = realpathSync(project);
  const clients = new Set<Socket>();
  const subscribed = new Set<Socket>();
  const server = createServer({ pauseOnConnect: true }, (socket) => {
    clients.add(socket);
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      clients.delete(socket);
      subscribed.delete(socket);
    });
    void ready.then(
      () => {
        if (socket.destroyed) return;
        let pending = '';
        socket.setEncoding('utf8');
        socket.on('data', (chunk) => {
          pending += chunk;
          let end: number;
          while ((end = pending.indexOf('\n')) >= 0) {
            if (end > 1024 * 1024) return socket.destroy();
            const line = pending.slice(0, end);
            pending = pending.slice(end + 1);
            void handle(socket, line);
          }
          if (pending.length > 1024 * 1024) socket.destroy();
        });
        socket.resume();
      },
      () => socket.destroy(),
    );
  });
  // 先独占服务地址，再打开数据库。重复启动不能关掉已有连接或清理旧进程的文件。
  server.listen(path);
  await once(server, 'listening');
  const ready = startHarness({
    data,
    project,
    onEvent(channel, payload) {
      if (channel.startsWith('agent:')) {
        for (const socket of subscribed) send(socket, { channel, payload });
      }
    },
  });
  const runtime = await ready.catch((error: unknown) => {
    server.close();
    throw error;
  });

  async function handle(socket: Socket, line: string) {
    let id: number | undefined;
    try {
      const parsed = request.parse(JSON.parse(line));
      id = parsed.id;
      const { method, input } = parsed;
      if (method === 'handshake') {
        subscribed.delete(socket);
        runtime.call(method, input);
        subscribed.add(socket);
        send(socket, {
          id,
          result: {
            protocolVersion: runtime.version,
            projectId: runtime.projectId,
            projectPath,
            build: process.env.DELA_HARNESS_BUILD,
            configured: usableLlmProviders().length > 0,
          },
        });
        return;
      }
      if (!subscribed.has(socket)) throw new Error('请先完成协议版本握手');
      if (method === 'list-sessions' || method === 'create-session') {
        if (input.projectId !== runtime.projectId) throw new Error('项目标识不符');
      }
      if (method === 'ask') {
        const sessionId = z.uuid().parse(input.sessionId);
        const chat = workspaceChatSchema.parse(await runtime.call('open-session', { sessionId }));
        if (!chat.configured || chat.modelUnavailable)
          throw new Error('服务器未配置可用模型，请检查该项目的模型配置');
      }
      // ask 的生命周期归运行进程所有。即使对端离开，也必须等到写回、收尾完成。
      const result = await runtime.call(method, input);
      send(socket, { id, result });
    } catch (error) {
      send(socket, {
        id,
        error:
          error instanceof Error && !(error instanceof z.ZodError) ? error.message : '无效的请求',
      });
    }
  }

  async function stop() {
    server.close();
    for (const socket of clients) socket.destroy();
    await runtime.close();
  }
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
  console.log('Dela Harness ready');
}

async function main() {
  const { values, positionals } = parseArgs({
    options: { project: { type: 'string' }, data: { type: 'string' } },
    allowPositionals: true,
  });
  const [command] = positionals;
  if (
    !values.data ||
    positionals.length !== 1 ||
    !(
      (command === 'serve' && values.project) ||
      ((command === 'attach' || command === 'self-test') && !values.project)
    )
  )
    throw new Error('dela-harness serve --data DIR --project DIR | dela-harness attach --data DIR');
  if (process.platform !== 'linux') throw new Error('远程进程试点仅支持 Linux');
  process.umask(0o077);
  const dir = resolve(values.data);
  if (command !== 'attach') mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
    throw new Error('数据目录须由当前用户独占，权限为 0700');
  const data = realpathSync(dir);
  const path = join(data, 'agent.sock');
  if (command !== 'self-test' && Buffer.byteLength(path) > 107) throw new Error('数据目录路径过长');
  if (command === 'attach') {
    const socket = createConnection(path);
    await once(socket, 'connect');
    socket.on('error', () => (process.exitCode = 1));
    socket.on('close', () => process.stdin.destroy());
    process.stdout.on('error', () => socket.destroy());
    process.stdin.pipe(socket).pipe(process.stdout);
    return;
  }
  process.env.HOME = join(data, 'home');
  process.env.PI_CODING_AGENT_DIR = join(data, 'pi');
  process.env.PI_OFFLINE = '1';
  if (command === 'self-test') return selfTest(data);
  await serve(data, values.project!, path);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '启动失败');
  process.exitCode = 1;
});
