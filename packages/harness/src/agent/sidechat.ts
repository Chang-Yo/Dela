// 旁问借用主会话的历史，独立保存工具输出，保留时才写出会话记录。
import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import type { AgentSession, AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import {
  agentContract,
  type ChatAskInput,
  type SidechatView,
  type WorkspaceChat,
} from '@dela-agent/platform/protocol/agent';
import { agentEnvironment } from './environment';
import { releaseChatAttachments } from './media';
import { loadPi, openPiSession, writeSessionFile } from './pi';
import { usableLlmProviders } from './providers';
import { live } from './session/live';
import { createReplyStream, projectMessages, snapshot } from './session/projection';
import { composePrompt } from './session/prompt';
import { messageMetadata, readUserMessage, withUserMetadata } from './session/message-meta';
import { adoptSessionFile, readySelection, row, sessionCwd } from './session/store';
import { emit } from '@dela-agent/platform/ports';
import { cloneSessionArtifacts, deleteSessionArtifacts, type SessionHarness } from '../harness';
import { runningTasks } from './tasks';

interface Side {
  sessionId: string;
  cwd: string;
  harness: SessionHarness;
  session: AgentSession;
  refreshContext: () => Promise<void>;
  providerId: string;
  /** 借来的主会话条目：Pi 压缩后消息数量会变化，不能用数组下标作为边界。 */
  baseEntryIds: Set<string>;
  run?: {
    cancelled: boolean;
    done: Promise<void>;
    reply: ReturnType<typeof createReplyStream>;
  };
  unsubscribe: () => void;
}

const sides = new Map<string, Side>();
const opening = new Map<string, Promise<Side>>();

function messages(side: Side) {
  const metadata = messageMetadata(side.session.sessionManager.getBranch());
  return side.session.sessionManager
    .buildSessionProjection()
    .entries.flatMap(({ sourceEntry, messages }) =>
      side.baseEntryIds.has(sourceEntry.id)
        ? []
        : messages.map((message) => withUserMetadata(message, metadata.get(sourceEntry.id))),
    );
}

function view(parentId: string, side: Side): SidechatView {
  return {
    parentId,
    running: Boolean(side.run),
    activeTool: side.run?.reply.activeTool,
    messages: side.run ? side.run.reply.snapshot() : projectMessages(messages(side)),
  };
}

function publish(parentId: string, side: Side) {
  emit(agentContract, 'sidechat-update', view(parentId, side));
}

function stream(parentId: string, side: Side) {
  const message = side.run?.reply.update();
  if (message)
    emit(agentContract, 'sidechat-stream', {
      sessionId: parentId,
      message,
      activeTool: side.run?.reply.activeTool,
    });
}

function onEvent(parentId: string, side: Side, event: AgentSessionEvent) {
  switch (event.type) {
    case 'tool_execution_start':
    case 'tool_execution_end':
      side.run?.reply.trackTool(event);
      publish(parentId, side);
      break;
    case 'tool_execution_update':
      side.run?.reply.trackTool(event);
      stream(parentId, side);
      break;
    case 'message_update':
      stream(parentId, side);
      break;
    case 'compaction_end':
    case 'message_end':
      // Pi 先通知监听者再把这条消息写进会话记录，而旁问的快照读的是记录：等写入后再推送。
      queueMicrotask(() => publish(parentId, side));
      break;
  }
}

/** 旁问的起点：主会话当前分支上的记录；主会话正在回答时退到这一轮提问之前。 */
async function sidechatSource(id: string) {
  const meta = row(id);
  const { selection } = readySelection(meta);
  const entry = live.get(id);
  const manager =
    entry?.session.sessionManager ??
    (existsSync(meta.file) ? (await loadPi()).SessionManager.open(meta.file) : null);
  let branch = manager?.getBranch() ?? [];
  // 本轮提问可能还没写进记录（发送前要先拍目录快照），按 turnId 认，不能只看最后一条用户消息。
  const turnId = entry?.run?.id;
  const metadata = messageMetadata(branch);
  const asking = turnId
    ? branch.findIndex(
        (item) =>
          item.type === 'message' &&
          item.message.role === 'user' &&
          readUserMessage(item.message, metadata.get(item.id)).meta.turnId === turnId,
      )
    : -1;
  if (asking >= 0) branch = branch.slice(0, asking);
  const cwd = entry?.cwd ?? sessionCwd(meta.project_id, meta.cwd);
  return { meta, cwd, selection, branch };
}

async function createSide(parentId: string): Promise<Side> {
  const { meta, cwd, selection, branch } = await sidechatSource(parentId);
  const pi = await loadPi();
  const inMemory = pi.SessionManager.inMemory(
    cwd,
    meta.file ? { parentSession: meta.file } : undefined,
    branch,
  );
  const sideSessionId = `sidechat-${parentId}`;
  const { session, refreshContext, harness } = await openPiSession({
    cwd,
    inMemory,
    selection,
    ...(await agentEnvironment((): number => harness.toolOutputLimits.maxTokens).sessionOptions(
      meta.project_id,
      cwd,
      parentId,
      sideSessionId,
    )),
    sessionId: sideSessionId,
    getActiveTasks: () => runningTasks(parentId),
  });
  try {
    cloneSessionArtifacts(parentId, sideSessionId, branch);
  } catch (error) {
    harness.dispose();
    session.dispose();
    deleteSessionArtifacts(sideSessionId);
    throw error;
  }
  const side: Side = {
    sessionId: sideSessionId,
    cwd,
    harness,
    session,
    refreshContext,
    providerId: selection.provider.id,
    baseEntryIds: new Set(session.sessionManager.getBranch().map(({ id }) => id)),
    unsubscribe: () => {},
  };
  side.unsubscribe = session.subscribe((event) => onEvent(parentId, side, event));
  return side;
}

export async function openSidechat(parentId: string): Promise<SidechatView> {
  const existing = sides.get(parentId);
  if (existing) return view(parentId, existing);
  let pending = opening.get(parentId);
  if (!pending) {
    pending = createSide(parentId).finally(() => opening.delete(parentId));
    opening.set(parentId, pending);
  }
  const side = await pending;
  sides.set(parentId, side);
  return view(parentId, side);
}

function requireSide(parentId: string): Side {
  const side = sides.get(parentId);
  if (!side) throw new Error('旁问已关闭');
  return side;
}

export async function askSidechat(parentId: string, input: ChatAskInput): Promise<SidechatView> {
  const side = requireSide(parentId);
  if (side.run) throw new Error('请等待旁问回答完成');
  if (!usableLlmProviders().some(({ id }) => id === side.providerId))
    throw new Error('模型提供商已停用或不可用，请重新启用');
  const { prompt, images } = composePrompt(input, row(parentId).project_id, side.cwd);
  let finish!: () => void;
  const run = {
    reply: createReplyStream(side.session, () => messages(side)),
    cancelled: false,
    done: new Promise<void>((resolve) => (finish = resolve)),
  };
  side.run = run;
  publish(parentId, side);
  try {
    await side.refreshContext();
    if (!run.cancelled) {
      side.harness.adoptReadyCompaction();
      await side.session.prompt(prompt, images.length ? { images } : undefined);
      const last = side.session.messages.findLast((message) => message.role === 'assistant');
      if (!run.cancelled && last && last.stopReason !== 'error' && last.stopReason !== 'aborted')
        side.harness.maybeStartBackgroundCompaction();
    }
  } finally {
    releaseChatAttachments(input.attachments);
    side.run = undefined;
    if (sides.get(parentId) === side) publish(parentId, side);
    finish();
  }
  return view(parentId, side);
}

export function cancelSidechat(parentId: string) {
  const side = sides.get(parentId);
  if (side?.run) side.run.cancelled = true;
  void side?.session.abort();
}

export async function closeSidechat(parentId: string): Promise<void> {
  const side = sides.get(parentId) ?? (await opening.get(parentId)?.catch(() => undefined));
  if (!side) return;
  sides.delete(parentId);
  side.harness.dispose();
  if (side.run) {
    side.run.cancelled = true;
    await side.session.abort();
    await side.run.done;
  }
  side.unsubscribe();
  side.session.dispose();
  deleteSessionArtifacts(side.sessionId);
  emit(agentContract, 'sidechat-closed', { parentId });
}

export async function keepSidechat(parentId: string): Promise<WorkspaceChat> {
  const side = requireSide(parentId);
  if (side.run) throw new Error('请等待旁问回答完成');
  if (!messages(side).length) throw new Error('旁问还没有内容');
  const manager = side.session.sessionManager;
  const header = manager.getHeader();
  if (!header) throw new Error('旁问记录缺少会话头');
  const keptId = randomUUID();
  let file: string | undefined;
  try {
    file = writeSessionFile(header, manager.getEntries());
    const branch = manager.getBranch();
    cloneSessionArtifacts(parentId, keptId, branch);
    cloneSessionArtifacts(side.sessionId, keptId, branch);
    adoptSessionFile(row(parentId), file, '旁问：', keptId);
  } catch (error) {
    deleteSessionArtifacts(keptId);
    if (file) rmSync(file, { force: true });
    throw error;
  }
  await closeSidechat(parentId);
  return snapshot(keptId);
}

export function hasSidechats(): boolean {
  return sides.size > 0;
}

export function shutdownSidechats(): Promise<void> {
  return Promise.all([...sides.keys()].map(closeSidechat)).then(() => {});
}
