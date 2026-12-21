#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { hostPorts } from '@dela-agent/platform/ports';
import { updateSessionVisibility } from '../agent/session/commands';
import { once } from 'node:events';
import {
  existsSync,
  readFileSync,
  writeFileSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  unlinkSync,
} from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { startHarness } from './index';
import { usableLlmProviders } from '../agent/providers';
import { createRunCodeTool } from '../harness/ptc/run-code-tool';
import {
  agentContract,
  remoteRequestSchema,
  runEventSchema,
  workspaceChatSchema,
} from '@dela-agent/platform/protocol/agent';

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
    'request-status',
    'decide-command',
    'update-session',
    'set-effort',
    'list-models',
    'set-model',
    'run-command',
    'list-commands',
    'fork',
    'stop-task',
    'withdraw-queued',
    'list-turn-changes',
    'read-turn-changes',
    'read-turn-file-change',
  ]),
  input: z.record(z.string(), z.unknown()),
});

function send(socket: Socket, message: unknown) {
  if (!socket.writable) return;
  // 容量落后的订阅者可以重新读取快照，不能让它堵住所有任务。
  if (socket.writableLength > 8 * 1024 * 1024) socket.destroy();
  else socket.write(JSON.stringify(message) + '\n');
}

async function serve(data: string, project: string, path: string, node?: string) {
  const projectPath = realpathSync(project);
  let sequence = 0;
  const waiting = new Map<
    string,
    { id: string; runId: string; command: string; finish: (allow: boolean) => void }
  >();
  function snapshot(value: unknown) {
    const chat = workspaceChatSchema.parse(value);
    const record = hostPorts()
      .database()
      .prepare(
        'SELECT request_id AS requestId, run_id AS runId,status FROM remote_requests WHERE session_id=? ORDER BY rowid DESC LIMIT 1',
      )
      .get(chat.sessionId);
    const pending = chat.sessionId && waiting.get(chat.sessionId);
    const approval =
      pending && pending.runId === chat.runId
        ? { id: pending.id, command: pending.command }
        : undefined;
    return {
      ...chat,
      remote: { sequence, approval, receipt: remoteRequestSchema.optional().parse(record) },
    };
  }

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
  function broadcast(channel: string, payload: unknown) {
    if (channel.startsWith('agent:')) {
      sequence++;
      if (channel === 'agent:run-event') {
        const { sessionId, runId, status } = runEventSchema.parse(payload);
        if (runId)
          hostPorts()
            .database()
            .prepare(`UPDATE remote_requests SET run_id=?,status=? WHERE session_id=?
            AND (status='pending' OR (run_id=? AND status IN ('running','waiting_input'))) AND (run_id IS NULL OR status!=?)`)
            .run(runId, status, sessionId, runId, status);
      }
      if (channel === 'agent:session-update') {
        const event = agentContract.events['session-update'].parse(payload);
        payload = { ...event, chat: snapshot(event.chat) };
      }
      if (channel === 'agent:session-stream')
        payload = { ...agentContract.events['session-stream'].parse(payload), sequence };
      for (const socket of subscribed) send(socket, { channel, payload, sequence });
    }
  }
  // 命令只在当前进程内存中等待。授权绑定会话、执行和单次随机编号，断线没有默认答案。
  function showDecision(sessionId: string, runId: string, status: 'waiting_input' | 'running') {
    broadcast('agent:run-event', { sessionId, runId, status });
    broadcast('agent:session-update', {
      sessionId,
      chat: runtime.call('open-session', { sessionId }),
    });
  }
  const ready = startHarness({
    data,
    project,
    onEvent: broadcast,
    async confirmCommand(sessionId, command, signal) {
      const { runId } = workspaceChatSchema.parse(runtime.call('open-session', { sessionId }));
      if (!runId || waiting.has(sessionId) || signal?.aborted) return false;
      return new Promise<boolean>((resolve) => {
        const id = randomUUID();
        const abort = () => finish(false);
        function finish(allow: boolean) {
          if (waiting.get(sessionId)?.id !== id) return;
          waiting.delete(sessionId);
          signal?.removeEventListener('abort', abort);
          resolve(allow && !signal?.aborted);
          showDecision(sessionId, runId!, 'running');
        }
        waiting.set(sessionId, { id, command, runId, finish });
        signal?.addEventListener('abort', abort, { once: true });
        showDecision(sessionId, runId, 'waiting_input');
      });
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
            node,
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
      if (method === 'decide-command') {
        const { sessionId, runId, approvalId, allow } = z
          .object({
            sessionId: z.uuid(),
            runId: z.uuid(),
            approvalId: z.uuid(),
            allow: z.boolean(),
          })
          .parse(input);
        const pending = waiting.get(sessionId);
        if (!pending || pending.id !== approvalId || pending.runId !== runId)
          throw new Error('此确认请求已失效');
        pending.finish(allow);
        send(socket, { id });
        return;
      }
      if (method === 'request-status') {
        const requestId = z.uuid().parse(input.requestId);
        const record = hostPorts()
          .database()
          .prepare(
            'SELECT request_id AS requestId,run_id AS runId,status FROM remote_requests WHERE request_id=?',
          )
          .get(requestId);
        send(socket, { id, result: record ?? null });
        return;
      }
      if (method === 'update-session') {
        const patch = z
          .object({ archived: z.boolean().optional(), pinned: z.boolean().optional() })
          .strict()
          .parse(input.patch);
        updateSessionVisibility(z.uuid().parse(input.sessionId), patch);
        send(socket, { id });
        return;
      }
      if (method === 'cancel-run') {
        const sessionId = z.uuid().parse(input.sessionId);
        const chat = workspaceChatSchema.parse(runtime.call('open-session', { sessionId }));
        if (!chat.running || z.uuid().parse(input.runId) !== chat.runId)
          throw new Error('该轮执行已结束，未停止其他任务');
        waiting.get(sessionId)?.finish(false);
        send(socket, { id, result: runtime.call(method, { sessionId }) });
        return;
      }
      if (method === 'ask') {
        const requestId = z.uuid().parse(input.requestId);
        const ask = agentContract.procedures.ask.input.parse(input);
        const { sessionId } = ask;
        const digest = createHash('sha256').update(JSON.stringify(ask)).digest('hex');
        const db = hostPorts().database();
        const prior = db
          .prepare('SELECT digest FROM remote_requests WHERE request_id=?')
          .get(requestId) as { digest: string } | undefined;
        const chat = snapshot(runtime.call('open-session', { sessionId }));
        if (prior) {
          if (prior.digest !== digest) throw new Error('该请求编号已用于其他内容');
          send(socket, { id, result: chat });
          return;
        }
        if (!chat.configured || chat.modelUnavailable)
          throw new Error('服务器未配置可用模型，请检查该项目的模型配置');
        if (chat.running || chat.remote.receipt?.status === 'pending')
          throw new Error('请等待当前回答完成');
        // 同一进程同步查重并登记，第一次异步调用之前已落盘。SSH 断开不影响执行。
        db.prepare(
          "INSERT INTO remote_requests(request_id,session_id,digest,status) VALUES(?,?,?,'pending')",
        ).run(requestId, sessionId, digest);
        try {
          const result = await runtime.call(method, ask);
          send(socket, { id, result: snapshot(result) });
        } catch (error) {
          db.prepare(
            "UPDATE remote_requests SET status='failed' WHERE request_id=? AND status='pending'",
          ).run(requestId);
          throw error;
        }
        return;
      }
      const result = await runtime.call(method, input);
      send(socket, {
        id,
        result:
          agentContract.procedures[method].output === workspaceChatSchema
            ? snapshot(result)
            : result,
      });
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
    for (const request of waiting.values()) request.finish(false);
    await runtime.close();
  }
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
  const launch = process.env.DELA_LAUNCH_ID;
  const build = process.env.DELA_HARNESS_BUILD;
  if (launch && build) {
    try {
      writeFileSync(join(data, 'agent.pid'), String(process.pid));
      writeFileSync(join(data, 'build'), build, { flush: true });
      writeFileSync(join(data, 'ready'), launch, { flush: true });
    } catch (error) {
      await stop();
      throw error;
    }
  }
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
      ((command === 'attach' || command === 'probe' || command === 'self-test') && !values.project)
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
  const binding = join(data, 'node-id');
  let node: string | undefined;
  if (existsSync(binding)) {
    node = createHash('sha256')
      .update(`dela-agent:${readFileSync('/etc/machine-id', 'utf8').trim()}:${process.getuid?.()}`)
      .digest('hex');
    if (readFileSync(binding, 'utf8') !== node) throw new Error('远程数据属于其他节点或账号');
  }
  const path = join(data, 'agent.sock');
  if (command !== 'self-test' && Buffer.byteLength(path) > 107) throw new Error('数据目录路径过长');
  if (command === 'probe') {
    // 安装锁内探测。只有明确拒绝连接且仍是本人同一个套接字，才清理崩溃遗留的地址。
    const before = lstatSync(path);
    if (!before.isSocket() || before.uid !== process.getuid?.())
      throw new Error('远程服务地址异常');
    const client = createConnection(path);
    try {
      await once(client, 'connect');
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== 'ECONNREFUSED' ||
        lstatSync(path).ino !== before.ino
      )
        throw error;
      unlinkSync(path);
    } finally {
      client.destroy();
    }
    return;
  }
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
  await serve(data, values.project!, path, node);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '启动失败');
  process.exitCode = 1;
});
