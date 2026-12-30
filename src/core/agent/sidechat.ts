// 标签旁问用独立会话持久化。旧协议按主会话操作的临时旁问仍只在内存中保留。
import type { AgentSession, AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import {
  agentContract,
  type ChatAskInput,
  type SidechatView,
  type WorkspaceChat,
} from '../protocol/agent';
import { agentEnvironment } from './environment';
import { releaseChatAttachments } from './media';
import { openPiSession, writeSessionFile } from './pi';
import { usableLlmProviders } from './providers';
import { live, sessionBranch, sessionRunning } from './session/live';
import { createReplyStream, projectMessages, snapshot } from './session/projection';
import { composePrompt } from './session/prompt';
import { messageMetadata, readUserMessage, withUserMetadata } from './session/message-meta';
import {
  adoptSessionFile,
  emptySidechatId,
  insertChildSession,
  modelChoice,
  readySelection,
  requirePiSync,
  row,
  sessionCwd,
  type SessionRow,
} from './session/store';
import { emit } from '../ports';
import { createLogger } from '../observability';
import { createSessionObserver } from './observe';

const sidechatLog = createLogger('agent.sidechat');

/** 主会话回答时退到本轮提问之前，避免带入尚未完成的工具调用。 */
function sidechatSource(meta: SessionRow) {
  if (meta.parent_id || meta.archived) throw new Error('请在未归档的主会话中发起旁问');
  const { branch, runningTurn } = sessionBranch(meta.id);
  const metadata = messageMetadata(branch);
  const asking = runningTurn
    ? branch.findIndex(
        (item) =>
          item.type === 'message' &&
          item.message.role === 'user' &&
          readUserMessage(item.message, metadata.get(item.id)).meta.turnId === runningTurn,
      )
    : -1;
  const cwd = live.get(meta.id)?.cwd ?? sessionCwd(meta.project_id, meta.cwd);
  const inMemory = requirePiSync().SessionManager.inMemory(
    cwd,
    meta.file ? { parentSession: meta.file } : undefined,
    asking >= 0 ? branch.slice(0, asking) : branch,
  );
  return { cwd, inMemory };
}

export function createSidechat(parentId: string): WorkspaceChat {
  const empty = emptySidechatId(parentId);
  if (empty && !sessionRunning(empty)) return snapshot(empty);
  const parent = row(parentId);
  const { inMemory } = sidechatSource(parent);
  const choice = modelChoice(parent);
  if (choice.kind === 'ready') {
    parent.provider_id = choice.selection.provider.id;
    parent.model = choice.selection.model;
    parent.effort = choice.selection.effort;
  }
  const start = inMemory.appendCustomEntry('dela-sidechat');
  const header = inMemory.getHeader();
  if (!header) throw new Error('旁问记录缺少会话头');
  const file = writeSessionFile(header, inMemory.getEntries());
  const id = insertChildSession(parent, '新旁问', parent.cwd, { file, start });
  sidechatLog.info('sidechat.create', { sessionId: id, data: { parentId } });
  return snapshot(id);
}

interface Side {
  cwd: string;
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

function stream(parentId: string, side: Side, immediate = false) {
  const message = side.run?.reply.update(immediate);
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
      if (event.parentToolCallId) stream(parentId, side, true);
      else publish(parentId, side);
      break;
    case 'tool_execution_update':
      if (event.toolName === 'run_code') break;
      if (event.parentToolCallId && event.toolName !== 'bash') break;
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

async function createSide(parentId: string): Promise<Side> {
  const meta = row(parentId);
  const { selection } = readySelection(meta);
  const { cwd, inMemory } = sidechatSource(meta);
  const { session, refreshContext } = await openPiSession({
    sessionId: parentId,
    sessionKind: 'sidechat',
    cwd,
    inMemory,
    selection,
    ...(await agentEnvironment().sessionOptions(meta.project_id, cwd)),
  });
  const side: Side = {
    cwd,
    session,
    refreshContext,
    providerId: selection.provider.id,
    baseEntryIds: new Set(session.sessionManager.getBranch().map(({ id }) => id)),
    unsubscribe: () => {},
  };
  const observe = createSessionObserver(parentId, () => undefined, 'sidechat');
  side.unsubscribe = session.subscribe((event) => {
    observe(event);
    onEvent(parentId, side, event);
  });
  sidechatLog.info('sidechat.open', {
    sessionId: parentId,
    data: { provider: selection.provider.id, model: selection.model },
  });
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
  const startedAt = Date.now();
  let failed: unknown;
  sidechatLog.info('sidechat.ask_start', {
    sessionId: parentId,
    data: { provider: side.providerId },
  });
  publish(parentId, side);
  try {
    await side.refreshContext();
    if (!run.cancelled) await side.session.prompt(prompt, images.length ? { images } : undefined);
  } catch (error) {
    failed = error;
    throw error;
  } finally {
    releaseChatAttachments(input.attachments);
    side.run = undefined;
    if (sides.get(parentId) === side) publish(parentId, side);
    sidechatLog[failed !== undefined ? 'error' : 'info']('sidechat.ask_end', {
      sessionId: parentId,
      durationMs: Date.now() - startedAt,
      ...(failed !== undefined ? { error: failed } : {}),
      data: { cancelled: run.cancelled },
    });
    finish();
  }
  return view(parentId, side);
}

export function cancelSidechat(parentId: string) {
  const side = sides.get(parentId);
  if (side?.run) side.run.cancelled = true;
  sidechatLog.info('sidechat.cancel', {
    sessionId: parentId,
    data: { running: Boolean(side?.run) },
  });
  void side?.session.abort();
}

export async function closeSidechat(parentId: string): Promise<void> {
  const side = sides.get(parentId) ?? (await opening.get(parentId)?.catch(() => undefined));
  if (!side) return;
  sides.delete(parentId);
  if (side.run) {
    side.run.cancelled = true;
    await side.session.abort();
    await side.run.done;
  }
  side.unsubscribe();
  side.session.dispose();
  sidechatLog.info('sidechat.close', { sessionId: parentId });
  emit(agentContract, 'sidechat-closed', { parentId });
}

export async function keepSidechat(parentId: string): Promise<WorkspaceChat> {
  const side = requireSide(parentId);
  if (side.run) throw new Error('请等待旁问回答完成');
  if (!messages(side).length) throw new Error('旁问还没有内容');
  const manager = side.session.sessionManager;
  const header = manager.getHeader();
  if (!header) throw new Error('旁问记录缺少会话头');
  const file = writeSessionFile(header, manager.getEntries());
  const keptId = adoptSessionFile(row(parentId), file, '旁问：');
  sidechatLog.info('sidechat.keep', { sessionId: keptId, data: { parentId } });
  const chat = snapshot(keptId);
  await closeSidechat(parentId);
  return chat;
}

export function hasSidechats(): boolean {
  return sides.size > 0;
}

export function shutdownSidechats(): Promise<void> {
  return Promise.all([...sides.keys()].map(closeSidechat)).then(() => {});
}
