// 每个工作台项目只订阅一次。断开连接只关闭 SSH，不结束服务器上的执行。
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { emit, hostPorts } from '@dela-agent/platform/ports';
import {
  agentContract,
  agentEvents,
  parseRemoteSession,
  remoteSessionKey,
  workspaceChatSchema,
  type WorkspaceChat,
} from '@dela-agent/platform/protocol/agent';
import { targetKey } from '@dela-agent/platform/remote/transport';
import { remoteIndex } from '@dela-agent/platform/remote/harness';
import { prepareRemoteHarness } from '@dela-agent/platform/remote/install';
import {
  workspaceContract,
  parseRemoteNodeId,
  type RemoteAgentRequest,
  type RemoteAgentState,
} from '../contract';
import { remoteTargetOf, remotePathIn } from './actions';

type Remote = Awaited<ReturnType<typeof prepareRemoteHarness>>;
interface Connection {
  id: string;
  root: string;
  target: string;
  ready: Promise<Remote>;
  active?: Remote;
}
const connections = new Map<string, Connection>();

function state(projectId: string): RemoteAgentState {
  const current = connections.get(projectId);
  return current?.active
    ? {
        projectId,
        connectionId: current.id,
        configured: current.active.client.configured,
        config: current.active.data + '/home/.dela/config.json',
      }
    : { projectId, connectionId: null };
}

export function disconnectRemote(projectId: string) {
  const connection = connections.get(projectId);
  if (!connection) return;
  connections.delete(projectId);
  void connection.active?.client.close();
  emit(workspaceContract, 'remoteAgentChanged', state(projectId));
}
export function disconnectAllRemoteAgents() {
  for (const project of connections.keys()) disconnectRemote(project);
}

function currentConnection(projectId: string) {
  const current = connections.get(projectId);
  if (!current) return;
  try {
    const { target, root } = remoteTargetOf(projectId);
    if (root === current.root && targetKey(target) === current.target) return current;
  } catch (error) {
    disconnectRemote(projectId);
    throw error;
  }
  disconnectRemote(projectId);
  return;
}

export async function remoteAgent({
  projectId,
  action,
}: RemoteAgentRequest): Promise<RemoteAgentState> {
  if (action === 'disconnect') disconnectRemote(projectId);
  if (action !== 'connect') return state(projectId);
  let connection = currentConnection(projectId);
  if (!connection) {
    const { target, root } = remoteTargetOf(projectId);
    const { paths } = hostPorts();
    const diagnostics = join(paths.home(), '.dela', 'diagnostics');
    const id = randomUUID();
    const ready = prepareRemoteHarness({
      target,
      project: root,
      archive: join(paths.bundled('remote-harness'), 'runtime.tgz'),
      indexDirectory: join(paths.userData(), 'remote-index', projectId),
      record(metric) {
        try {
          mkdirSync(diagnostics, { recursive: true, mode: 0o700 });
          appendFileSync(
            join(diagnostics, 'remote.jsonl'),
            JSON.stringify({ time: Date.now(), ...metric }) + '\n',
            { mode: 0o600 },
          );
        } catch {
          // 诊断目录不可写时，仍须向用户返回任务的真实结果。
        }
      },

      onDisconnect() {
        if (connections.get(projectId)?.id === id) disconnectRemote(projectId);
      },
      onEvent(channel, payload) {
        const current = connections.get(projectId);
        if (current?.id !== id || !current.active) return;
        forwardEvent(projectId, current, channel, payload);
      },
    });
    connection = { id, root, target: targetKey(target), ready };
    connections.set(projectId, connection);
  }
  try {
    const remote = await connection.ready;
    if (currentConnection(projectId) !== connection) {
      void remote.client.close();
      throw new Error('项目连接已失效，请重新连接');
    }
    if (!connection.active) {
      connection.active = remote;
      emit(workspaceContract, 'remoteAgentChanged', state(projectId));
      emit(workspaceContract, 'remoteChange', connection.root);
    }
    return state(projectId);
  } catch (error) {
    if (connections.get(projectId) === connection) disconnectRemote(projectId);
    throw error;
  }
}

function desktopMessage(projectId: string, message: WorkspaceChat['messages'][number]) {
  if (!message.sessions) return message;
  return {
    ...message,
    sessions: message.sessions.map((item) => ({
      ...item,
      id: remoteSessionKey(projectId, item.id),
    })),
  };
}

function desktopChat(
  projectId: string,
  connection: Connection,
  chat: WorkspaceChat,
): WorkspaceChat {
  if (!chat.sessionId || !chat.remote || chat.projectId !== connection.active?.client.projectId)
    throw new Error('服务器返回的项目与当前会话不符');
  return {
    ...chat,
    projectId,
    sessionId: remoteSessionKey(projectId, chat.sessionId),
    remote: { ...chat.remote, connectionId: connection.id },
    messages: chat.messages.map((message) => desktopMessage(projectId, message)),
    subagent: chat.subagent && {
      ...chat.subagent,
      parentId: remoteSessionKey(projectId, chat.subagent.parentId),
    },
  };
}

function forwardEvent(
  projectId: string,
  connection: Connection,
  channel: string,
  payload: unknown,
) {
  const key = (id: string) => remoteSessionKey(projectId, id);
  switch (channel) {
    case 'agent:session-title-changed':
      return emit(agentContract, 'session-title-changed', { projectId });
    case 'agent:session-update': {
      const { chat } = agentEvents['session-update'].parse(payload);
      const mapped = desktopChat(projectId, connection, chat);
      return emit(agentContract, 'session-update', { sessionId: mapped.sessionId!, chat: mapped });
    }
    case 'agent:session-stream': {
      const event = agentEvents['session-stream'].parse(payload);
      return emit(agentContract, 'session-stream', {
        ...event,
        sessionId: key(event.sessionId),
        message: desktopMessage(projectId, event.message),
      });
    }
    case 'agent:run-event': {
      const event = agentEvents['run-event'].parse(payload);
      emit(agentContract, 'run-event', { ...event, sessionId: key(event.sessionId) });
      if (['completed', 'failed', 'stopped', 'interrupted'].includes(event.status))
        emit(workspaceContract, 'remoteChange', connection.root);
      return;
    }
    case 'agent:queue': {
      const event = agentEvents.queue.parse(payload);
      emit(agentContract, 'queue', { ...event, sessionId: key(event.sessionId) });
    }
  }
}

export async function remoteCommand({
  projectId,
  sessionId,
  runId,
  approvalId,
  allow,
}: z.infer<typeof workspaceContract.procedures.remoteCommand.input>) {
  const client = currentConnection(projectId)?.active?.client;
  if (!client) throw new Error('请先重新连接远程项目');
  await client.decide(sessionId, runId, approvalId, allow);
}

export async function updateRemoteSession(
  projectId: string,
  sessionId: string,
  patch: { archived?: boolean; pinned?: boolean },
) {
  const client = currentConnection(projectId)?.active?.client;
  if (!client) throw new Error('请先连接远程项目');
  await client.update(sessionId, patch);
}

// 只有本地调用返回 undefined。远端失联或方法不受支持时直接拒绝，不能送到本机模型。
export function remoteAgentCall(name: string, input: unknown): Promise<unknown> | undefined {
  const args = z.record(z.string(), z.unknown()).parse(input);
  const projectCall = name === 'list-sessions' || name === 'create-session';
  const session = parseRemoteSession(typeof args.sessionId === 'string' ? args.sessionId : null);
  if (!session && !projectCall) return;
  const projectId =
    session?.projectId ?? agentContract.procedures['create-session'].input.parse(args).projectId;
  if (!projectId || (!session && !hostPorts().projects.remoteOf(projectId))) return;
  return dispatch(projectId, name, args, session?.sessionId);
}

async function dispatch(
  projectId: string,
  name: string,
  args: Record<string, unknown>,
  sessionId?: string,
) {
  const connection = currentConnection(projectId);
  if (!connection?.active) {
    if (name === 'list-sessions') {
      const { query } = agentContract.procedures['list-sessions'].input.parse(args);
      if (query) return [];
      const index = await remoteIndex(
        join(hostPorts().paths.userData(), 'remote-index', projectId),
      );
      const labels = {
        idle: '空闲',
        running: '运行中',
        pending: '已提交',
        waiting_input: '待确认',
        completed: '已完成',
        failed: '失败',
        interrupted: '中断',
        stopped: '已停止',
      };
      return index.map((item) => {
        const time = new Date(item.observedAt).toISOString();
        return {
          id: remoteSessionKey(projectId, item.sessionId),
          projectId,
          updatedAt: time,
          createdAt: time,
          title: '离线 · ' + item.sessionId.slice(0, 8) + ' · 上次' + labels[item.status],
        };
      });
    }
    throw new Error('请先连接远程项目');
  }
  const { client } = connection.active;
  if (name === 'list-sessions') {
    const { query } = agentContract.procedures['list-sessions'].input.parse(args);
    const list = await client.list(query).catch((error: unknown) => {
      if (connections.get(projectId) !== connection) return [];
      throw error;
    });
    if (connections.get(projectId) !== connection) return [];
    return list.map((item) => ({ ...item, projectId, id: remoteSessionKey(projectId, item.id) }));
  }
  if (!Object.hasOwn(agentContract.procedures, name)) throw new Error('未知的远程操作');
  const method = name as keyof typeof agentContract.procedures;
  const input = { ...args, sessionId, projectId: client.projectId };
  if (method === 'ask') {
    if (!sessionId) throw new Error('缺少远端会话');
    const references = z
      .array(z.object({ id: z.string(), title: z.string() }))
      .optional()
      .parse(args.sessions);
    const sessions = references?.map((item) => {
      const ref = parseRemoteSession(item.id);
      if (ref?.projectId !== projectId) throw new Error('只能引用同一台服务器、同一个项目的会话');
      return { ...item, id: ref.sessionId };
    });
    const ask = agentContract.procedures.ask.input.parse({ ...input, sessions });
    if (!ask.requestId) throw new Error('远程发送缺少请求编号');
    if (ask.images?.length || ask.attachments.length || ask.materials?.length)
      throw new Error('远程会话请引用项目内的文件');
    ask.context = ask.context.map((path) => {
      const node = parseRemoteNodeId(path);
      if (node && node.projectId !== projectId) throw new Error('请引用当前项目文件');
      return remotePathIn(connection.root, node?.path ?? path);
    });
    return desktopChat(projectId, connection, await client.ask(sessionId, ask, ask.requestId));
  }
  const result = await client.invoke(method, input);
  if (connections.get(projectId) !== connection)
    throw new Error('远程连接已断开，操作结果请在重连后确认');
  return agentContract.procedures[method].output === workspaceChatSchema
    ? desktopChat(projectId, connection, workspaceChatSchema.parse(result))
    : result;
}
