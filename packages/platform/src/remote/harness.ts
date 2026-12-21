import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import {
  AGENT_PROTOCOL_VERSION,
  agentContract,
  agentEvents,
  remoteRequestSchema,
  runStatusSchema,
  workspaceChatSchema,
  type ChatAskInput,
  type WorkspaceChat,
} from '../protocol/agent';
import { locateSsh, shellQuote, sshBaseArguments, type RemoteTarget } from './transport';

const indexEntry = z
  .object({
    projectId: z.uuid(),
    sessionId: z.uuid(),
    status: runStatusSchema.or(z.literal('idle')),
    observedAt: z.int().nonnegative().max(8640000000000000),
  })
  .strict();

/** 断开后只认原来绑定的项目编号和固定索引字段。损坏的记录由下一次在线读取修复。 */
export async function remoteIndex(directory: string) {
  const pin = await readFile(join(directory, 'project-id'), 'utf8').catch(() => null);
  const project = z.uuid().safeParse(pin);
  if (!project.success) return [];
  const dir = join(directory, project.data);
  const files = await readdir(dir).catch(() => []);
  const entries: z.infer<typeof indexEntry>[] = [];
  for (const file of files) {
    if (!file.endsWith('.json') || !z.uuid().safeParse(file.slice(0, -5)).success) continue;
    try {
      const entry = indexEntry.parse(JSON.parse(await readFile(join(dir, file), 'utf8')));
      if (entry.projectId === project.data && entry.sessionId + '.json' === file)
        entries.push(entry);
    } catch {
      continue;
    }
  }
  return entries.sort((a, b) => b.observedAt - a.observedAt);
}

const handshake = z.object({
  protocolVersion: z.literal(AGENT_PROTOCOL_VERSION),
  projectId: z.uuid(),
  projectPath: z.string().optional(),
  node: z.string().optional(),
  build: z.string().optional(),
  configured: z.boolean().default(false),
});
const frame = z.union([
  z.object({ channel: z.string(), payload: z.unknown(), sequence: z.int().nonnegative() }),
  z.object({
    id: z.int().positive(),
    result: z.unknown().optional(),
    error: z.string().optional(),
  }),
]);

/** 服务器上的进程先独立启动。这条 SSH 连接只负责收发消息，断开后绝不重发 ask。 */
export async function connectRemoteHarness(options: {
  target: RemoteTarget;
  executable: string;
  data: string;
  indexDirectory: string;
  knownHosts?: string;
  expected?: { projectPath: string; build: string; projectId?: string; node?: string };
  onEvent?: (channel: string, payload: unknown) => void;
  onDisconnect?: () => void;
}) {
  const { target, indexDirectory } = options;
  const command = [options.executable, 'attach', '--data', options.data].map(shellQuote).join(' ');
  const ssh = spawn(
    locateSsh(),
    [
      '-T',
      ...sshBaseArguments(target, { knownHosts: options.knownHosts }),
      '-o',
      'StrictHostKeyChecking=yes',
      '--',
      target.host,
      command,
    ],
    { windowsHide: true },
  );
  const lines = createInterface({ input: ssh.stdout });
  const disconnected = new Promise<void>((resolve) => ssh.once('close', () => resolve()));
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let sequence = 0;
  let lastEvent: number | undefined;
  let offline = false;
  let projectId: string | undefined;

  function close() {
    if (offline) return disconnected;
    offline = true;
    lines.close();
    ssh.stdin.end();
    ssh.kill();
    for (const call of pending.values())
      call.reject(new Error('远程连接已断开，任务可能仍在执行，请重连查看状态'));
    pending.clear();
    options.onDisconnect?.();
    return disconnected;
  }
  ssh.on('error', close);
  ssh.on('close', close);
  ssh.stdin.on('error', close);
  ssh.stderr.resume();

  // 只允许固定字段落盘。文件名也要验证，不能直接拼接远端传来的字符串。
  function record(session: string, status: string) {
    const sessionId = z.uuid().parse(session);
    if (!projectId) throw new Error('握手尚未完成');
    const dir = join(indexDirectory, projectId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, sessionId + '.json');
    const index = { projectId, sessionId, status, observedAt: Date.now() };
    const temp = join(dir, randomUUID() + '.tmp');
    writeFileSync(temp, JSON.stringify(index), { mode: 0o600, flag: 'wx' });
    renameSync(temp, file);
  }
  function snapshot(value: unknown): WorkspaceChat {
    const chat = workspaceChatSchema.parse(value);
    if (chat.projectId !== projectId || !chat.sessionId) throw new Error('收到其他项目的会话');
    record(
      chat.sessionId,
      chat.remote?.approval
        ? 'waiting_input'
        : chat.running
          ? 'running'
          : (chat.remote?.receipt?.status ?? 'idle'),
    );
    return chat;
  }

  lines.on('line', (line) => {
    if (offline) return;
    try {
      const message = frame.parse(JSON.parse(line));
      if ('channel' in message) {
        if (!projectId || !message.channel.startsWith('agent:')) return;
        // SSH 字节流有序。检测到丢帧就放弃本次订阅，重连后用整份会话恢复。
        if (lastEvent !== undefined && message.sequence !== lastEvent + 1) return void close();
        lastEvent = message.sequence;
        const name = message.channel.slice(6);
        if (!Object.hasOwn(agentEvents, name)) return;
        const event = agentEvents[name as keyof typeof agentEvents].parse(message.payload);
        if (name === 'run-event') {
          const run = agentEvents['run-event'].parse(event);
          record(run.sessionId, run.status);
        }
        options.onEvent?.(message.channel, event);
        return;
      }
      const call = pending.get(message.id);
      if (!call) return;
      pending.delete(message.id);
      if (message.error) call.reject(new Error(message.error));
      else call.resolve(message.result);
    } catch {
      close();
    }
  });

  async function call(method: string, input: unknown) {
    if (offline) throw new Error('请重新连接远程项目');
    const id = ++sequence;
    const message = JSON.stringify({ id, method, input });
    return new Promise<unknown>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ssh.stdin.write(message + '\n');
    });
  }

  const timeout = setTimeout(close, 20000);
  let configured = false;
  try {
    const result = await call('handshake', { protocolVersion: AGENT_PROTOCOL_VERSION });
    const info = handshake.parse(result);
    const expected = options.expected;
    if (
      expected &&
      (info.projectPath !== expected.projectPath ||
        (expected.projectId && info.projectId !== expected.projectId))
    )
      throw new Error('远程项目身份不符，已停止连接');
    if (expected?.node && info.node !== expected.node)
      throw new Error('服务运行在其他节点，请连接固定节点');
    if (expected && info.build !== expected.build)
      throw new Error('远程进程版本不同，请先确认已有任务完成并停止旧进程');
    configured = info.configured;
    projectId = info.projectId;
  } catch (error) {
    close();
    throw error;
  } finally {
    clearTimeout(timeout);
  }
  return {
    projectId,
    configured,
    close,
    async invoke(method: keyof typeof agentContract.procedures, input: unknown) {
      const procedure = agentContract.procedures[method];
      const value = await call(method, procedure.input.parse(input));
      return procedure.output === workspaceChatSchema
        ? snapshot(value)
        : procedure.output.parse(value);
    },
    async decide(sessionId: string, runId: string, approvalId: string, allow: boolean) {
      await call('decide-command', { sessionId, runId, approvalId, allow });
    },
    async status(requestId: string) {
      return remoteRequestSchema.nullable().parse(await call('request-status', { requestId }));
    },
    async update(sessionId: string, patch: { archived?: boolean; pinned?: boolean }) {
      await call('update-session', { sessionId, patch });
      if (patch.archived !== undefined) record(sessionId, patch.archived ? 'archived' : 'idle');
    },
    async list(query = '') {
      return agentContract.procedures['list-sessions'].output.parse(
        await call('list-sessions', { projectId, query }),
      );
    },
    async create() {
      return snapshot(await call('create-session', { projectId }));
    },
    async open(sessionId: string) {
      return snapshot(await call('open-session', { sessionId }));
    },
    async ask(sessionId: string, input: ChatAskInput, requestId: string = randomUUID()) {
      return snapshot(await call('ask', { ...input, sessionId, requestId }));
    },
    async cancel(sessionId: string, runId: string) {
      return agentContract.procedures['cancel-run'].output.parse(
        await call('cancel-run', { sessionId, runId }),
      );
    },
  };
}
