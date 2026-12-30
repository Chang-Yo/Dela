// Pi 的消息与会话状态映射为界面的 WorkspaceChat。
import { statSync } from 'node:fs';
import type {
  AgentSession,
  AgentSessionEvent,
  SessionManager,
} from '@earendil-works/pi-coding-agent';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { ImageContent, TextContent } from '@earendil-works/pi-ai';
import type {
  AgentToolResult,
  ContextUsageView,
  TaskNoticeDetails,
  WorkspaceChat,
} from '../../protocol/agent';
import { emit } from '../../ports';
import { agentContract } from '../../protocol/agent';
import { diffStatOf } from '../../protocol/diff';
import { bashOutputPreview, searchSources, type ProgramDetails } from '../program-tools';
import { runningTasks } from '../tasks';
import { live, visibleBranch, type Live } from './live';
import {
  listChildSessions,
  modelChoice,
  requirePiSync,
  row,
  sessionCwd,
  type ModelChoice,
} from './store';
import {
  messageMetadata,
  readUserMessage,
  splitMeta,
  textOf,
  withUserMetadata,
} from './message-meta';

export { encodeMeta, splitMeta, textOf } from './message-meta';

type ChatMessage = WorkspaceChat['messages'][number];
type PendingStep = AgentToolResult & { children?: AgentToolResult[] };

export const TASK_NOTICE = 'dela-task';

export const queuedTexts = (steering: readonly string[]) =>
  steering.map((text) => splitMeta(text).text);

function toolOutput(result: { content?: (TextContent | ImageContent)[]; details?: unknown }) {
  const image = (result.content ?? []).find((block) => block.type === 'image');
  return {
    text: textOf(result.content ?? []),
    ...(image ? { image: { mimeType: image.mimeType, data: image.data } } : {}),
    ...(result.details !== undefined ? { details: result.details } : {}),
  };
}

/** running 时末条回复不写 finishedAt（renderer 据此合并流式增量）；已完成的回复带本轮最后条目作分支锚点。 */
export function projectMessages(
  messages: AgentMessage[],
  pending?: Map<string, PendingStep>,
  running = false,
  entryIds?: (string | undefined)[],
): ChatMessage[] {
  const out: ChatMessage[] = [];
  let reply: ChatMessage | null = null;
  let lastUserAt = 0;
  let lastTurnId: string | undefined;
  const results = new Map<string, AgentToolResult>();
  const actions = new Map<AgentToolResult, AgentToolResult[]>();
  const interruptions = new Map<ChatMessage, string>();
  for (const [index, message] of messages.entries()) {
    const entryId = entryIds?.[index];
    if (message.role === 'user') {
      lastUserAt = message.timestamp;
      const { meta, text } = readUserMessage(message);
      lastTurnId = meta.turnId;
      out.push({ role: 'user', content: text, ...meta });
      reply = null;
    } else if (message.role === 'assistant') {
      if (!reply) {
        reply = {
          role: 'assistant',
          content: '',
          parts: [],
          toolResults: [],
          startedAt: lastUserAt || message.timestamp,
          ...(lastTurnId ? { turnId: lastTurnId } : {}),
        };
        out.push(reply);
      }
      for (const block of message.content) {
        if (block.type === 'thinking' && block.thinking.trim())
          reply.parts!.push({ type: 'reasoning', text: block.thinking });
        else if (block.type === 'text' && block.text)
          reply.parts!.push({ type: 'text', text: block.text });
        else if (block.type === 'toolCall') {
          const { children, ...step }: PendingStep = pending?.get(block.id) ?? {
            id: block.id,
            name: block.name,
            input: block.arguments,
          };
          results.set(block.id, step);
          if (children?.length) actions.set(step, children);
          const last = reply.parts!.at(-1);
          if (last?.type === 'tools') last.results.push(step);
          else reply.parts!.push({ type: 'tools', results: [step] });
          reply.toolResults!.push(step);
        }
      }
      if (message.stopReason === 'aborted') reply.stopped = true;
      // Pi 保留自动重试前的失败记录，只有同一条回复的最后一次尝试决定是否中断。
      if (message.stopReason === 'error')
        interruptions.set(reply, message.errorMessage ?? '未知错误');
      else interruptions.delete(reply);
      reply.finishedAt = message.timestamp + (message.durationMs ?? 0);
      if (entryId) reply.entryId = entryId;
    } else if (message.role === 'toolResult') {
      const step = results.get(message.toolCallId);
      if (step) {
        step.output = { ...toolOutput(message), ...(message.isError ? { isError: true } : {}) };
        if (message.nestedCalls) {
          step.output.details = {
            ...(typeof message.details === 'object' && message.details),
            calls: message.nestedCalls.calls,
            complete: message.nestedCalls.complete,
          };
          if (step.name === 'run_code' && message.nestedCalls.calls.length) {
            const { edits, searches, bashes } = (message.details ?? {}) as ProgramDetails;
            actions.set(
              step,
              message.nestedCalls.calls.map((call) => {
                const edit = edits?.[call.id];
                const sources = searches?.[call.id];
                const bashOutput = bashes?.[call.id];
                return {
                  id: call.id,
                  name: call.name,
                  input: call.arguments ?? (edit ? { path: edit.path } : {}),
                  ...(call.status !== 'unfinished' && { finishedAt: message.timestamp }),
                  ...(call.durationMs !== undefined && {
                    startedAt: message.timestamp - call.durationMs,
                  }),
                  ...(call.status === 'error' && {
                    output: { text: bashOutput ?? call.error ?? '', isError: true },
                  }),
                  ...(call.status !== 'error' &&
                    bashOutput !== undefined && { output: { text: bashOutput } }),
                  ...(edit && { output: { text: '', details: { stat: edit.stat } } }),
                  ...(sources && { output: { text: sources } }),
                };
              }),
            );
          }
        }
        step.finishedAt = message.timestamp;
      }
      if (entryId && reply) reply.entryId = entryId;
    } else if (message.role === 'custom' && message.customType === TASK_NOTICE) {
      // 唤醒父会话的通知开启新的一轮：随后的回复从通知算起，审阅对应这一轮。
      // 界面只显示正文；早期的通知没有 bodyStart，整段显示。
      const { bodyStart = 0, ...details } = message.details as TaskNoticeDetails & {
        bodyStart?: number;
      };
      if (details.turnId) {
        lastUserAt = message.timestamp;
        lastTurnId = details.turnId;
      }
      out.push({
        role: 'assistant',
        content:
          textOf(message.content).slice(bodyStart) ||
          (details.kind === 'bash' ? '没有输出' : '没有最终回复'),
        parts: [],
        task: details,
      });
      reply = null;
    } else if (message.role === 'custom') {
      // 扩展的可见消息自成一条，不并进前后的模型回复；display=false 的只给模型看。
      // appendEntry 写的扩展状态不是消息，根本不会出现在这里。
      if (message.display) {
        out.push({
          role: 'assistant',
          content: textOf(message.content),
          parts: [],
          extension: { customType: message.customType },
        });
        reply = null;
      }
    } else if (message.role === 'compactionSummary') {
      out.push({
        role: 'assistant',
        content: '（此前的对话已压缩为摘要）',
        parts: [],
        compacted: true,
      });
      reply = null;
    }
  }
  const last = out.at(-1);
  for (const [message, reason] of interruptions) {
    if (running && message === last) continue;
    message.interrupted = true;
    message.parts!.push({ type: 'text', text: `本次执行中断：${reason}` });
  }
  // 一轮可穿插多次工具调用，等所有片段归入回复后只拼接一次正文。
  for (const message of out) {
    if (message.parts?.length) {
      // toolResults 保留原始结果供模块使用。正文中的工具组只展示实际动作。
      for (const part of message.parts) {
        if (part.type !== 'tools') continue;
        part.results = part.results.flatMap((step) => {
          const calls = actions.get(step);
          if (!calls) return [step];
          if (
            step.output?.image ||
            (step.output?.isError && !calls.some((call) => call.output?.isError))
          )
            return [...calls, step];
          return calls;
        });
      }
      message.content = message.parts
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n\n');
    }
  }
  if (running && last?.role === 'assistant') {
    delete last.finishedAt;
    delete last.entryId;
  }
  if (running && (last?.role === 'user' || last?.task))
    out.push({
      role: 'assistant',
      content: '',
      parts: [],
      toolResults: [],
      startedAt: lastUserAt,
      ...(lastTurnId ? { turnId: lastTurnId } : {}),
    });
  return out;
}

// 界面显示整条分支，而不是 Pi 给模型的上下文（从摘要开始）：
// 压缩前的历史照常可见，压缩标记落在压缩发生的位置。
function branchMessages(manager: Pick<SessionManager, 'getBranch'>, start?: string | null) {
  const { sessionEntryToContextMessages } = requirePiSync();
  const branch = visibleBranch(manager.getBranch(), start);
  const metadata = messageMetadata(branch);
  return branch.flatMap((entry) =>
    sessionEntryToContextMessages(entry).map((message) => ({
      message: withUserMetadata(message, metadata.get(entry.id)),
      entryId: entry.type === 'message' ? entry.id : undefined,
    })),
  );
}

function storedMessages(
  manager: Pick<SessionManager, 'getBranch'>,
  start: string | null,
): ChatMessage[] {
  const branch = branchMessages(manager, start);
  return projectMessages(
    branch.map(({ message }) => message),
    undefined,
    false,
    branch.map(({ entryId }) => entryId),
  );
}

/** 运行中的分支：Pi 先通知再落盘，上下文比已落盘的上下文多出的尾部就是还没写入的消息。 */
export function liveMessages(session: AgentSession, start?: string | null): AgentMessage[] {
  const manager = session.sessionManager;
  const unsaved = session.messages.slice(manager.buildSessionProjection().messages.length);
  return [...branchMessages(manager, start).map(({ message }) => message), ...unsaved];
}

/** 主会话与旁问共用。完整快照记住最后一轮，流式更新只重新投影这一轮。
 * 一轮可能包含多次模型回复和工具结果，单独投影 streamingMessage 会丢掉前面的步骤。 */
export function createReplyStream(session: AgentSession, read = () => liveMessages(session)) {
  const steps = new Map<string, PendingStep>();
  let streamedAt = 0;
  let leaf: string | null | undefined;
  let lastMessage: AgentMessage | undefined;
  let turn: AgentMessage[] = [];

  function refresh() {
    const messages = read();
    const start = messages.findLastIndex(
      (message) =>
        message.role === 'user' ||
        (message.role === 'custom' &&
          message.customType === TASK_NOTICE &&
          (message.details as TaskNoticeDetails).turnId),
    );
    turn = messages.slice(Math.max(0, start));
    leaf = session.sessionManager.getLeafId();
    lastMessage = session.messages.at(-1);
    return messages;
  }

  return {
    get activeTool() {
      const active = [...steps.values()].findLast((step) => step.finishedAt === undefined);
      return (
        active?.children?.findLast((call) => call.finishedAt === undefined)?.name ?? active?.name
      );
    },
    trackTool(event: AgentSessionEvent) {
      if ('parentToolCallId' in event && event.parentToolCallId) {
        const parent = steps.get(event.parentToolCallId);
        if (parent?.name !== 'run_code') return;
        if (event.type === 'tool_execution_start') {
          (parent.children ??= []).push({
            id: event.toolCallId,
            name: event.toolName,
            input: event.args,
            startedAt: Date.now(),
          });
        } else if (event.type === 'tool_execution_update') {
          const call = parent.children?.find((child) => child.id === event.toolCallId);
          if (call?.name === 'bash') {
            const preview = bashOutputPreview(
              event.partialResult?.content,
              false,
              event.partialResult?.details,
            );
            if (preview !== undefined) call.output = { text: preview };
          }
        } else if (event.type === 'tool_execution_end') {
          const call = parent.children?.find((child) => child.id === event.toolCallId);
          if (!call) return;
          call.finishedAt = Date.now();
          if (call.name === 'bash') {
            const preview = bashOutputPreview(
              event.result?.content,
              event.isError,
              event.result?.details,
            );
            if (event.isError) call.output = { text: preview ?? '', isError: true };
            else if (preview !== undefined) call.output = { text: preview };
            else delete call.output;
          } else if (event.isError)
            call.output = { text: textOf(event.result.content).slice(0, 500), isError: true };
          else if (call.name === 'edit') {
            const stat = diffStatOf(event.result.details?.patch ?? null);
            if (stat) call.output = { text: '', details: { stat } };
          } else if (call.name === 'web_search') {
            const sources = searchSources(event.result.structuredContent);
            if (sources) call.output = { text: sources };
          }
        }
        return;
      }
      if (event.type === 'tool_execution_start') {
        steps.set(event.toolCallId, {
          id: event.toolCallId,
          name: event.toolName,
          input: event.args,
          startedAt: Date.now(),
        });
      } else if (event.type === 'tool_execution_update') {
        const step = steps.get(event.toolCallId);
        if (step) step.output = toolOutput(event.partialResult ?? {});
      } else if (event.type === 'tool_execution_end') {
        const step = steps.get(event.toolCallId);
        if (step) {
          step.output = {
            ...toolOutput(event.result ?? {}),
            ...(event.isError ? { isError: true } : {}),
          };
          step.finishedAt = Date.now();
        }
      }
    },
    snapshot: () => projectMessages(refresh(), steps, true),
    update(immediate = false) {
      const now = Date.now();
      if (!immediate && now - streamedAt < 100) return;
      streamedAt = now;
      // 切换分支、压缩或 Pi 尚未写入的消息变了时，重新读取当前分支。
      if (leaf !== session.sessionManager.getLeafId() || lastMessage !== session.messages.at(-1))
        refresh();
      const streaming = session.state.streamingMessage;
      const last = projectMessages(streaming ? [...turn, streaming] : turn, steps, true).at(-1);
      if (last?.role === 'assistant') return withoutToolImages(last);
    },
  };
}

const READ_CACHE_LIMIT = 30;
const readMessagesCache = new Map<
  string,
  { mtimeMs: number; size: number; messages: ChatMessage[] }
>();

function readMessages(file: string, start: string | null): ChatMessage[] {
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat) return [];
  const key = `${file}\0${start ?? ''}`;
  const cached = readMessagesCache.get(key);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    readMessagesCache.delete(key);
    readMessagesCache.set(key, cached);
    return cached.messages;
  }
  try {
    const { SessionManager } = requirePiSync();
    const messages = storedMessages(SessionManager.open(file), start);
    readMessagesCache.set(key, { mtimeMs: stat.mtimeMs, size: stat.size, messages });
    if (readMessagesCache.size > READ_CACHE_LIMIT) {
      const oldest = readMessagesCache.keys().next().value;
      if (oldest !== undefined) readMessagesCache.delete(oldest);
    }
    return messages;
  } catch {
    return [];
  }
}

/** 流式增量不带工具图片：图片已随工具结束的全量快照到过渲染端，
 *  而 ~100ms 一帧的增量重传 base64 会让 IPC 包随图片体积与历史步骤线性膨胀。 */
function withoutToolImages(message: ChatMessage): ChatMessage {
  const strip = (step: AgentToolResult): AgentToolResult => {
    if (!step.output?.image) return step;
    const { image: _image, ...output } = step.output;
    return { ...step, output };
  };
  const parts = message.parts?.map((part) =>
    part.type === 'tools' ? { ...part, results: part.results.map(strip) } : part,
  );
  return {
    ...message,
    ...(message.toolResults && { toolResults: message.toolResults.map(strip) }),
    ...(parts && { parts }),
  };
}

/** 经 IPC 发往界面的流式帧额外剥离不展示的思考全文，避免思考期间反复序列化大文本。 */
export function stripStreamReasoning(message: ChatMessage): ChatMessage {
  if (!message.parts?.some((part) => part.type === 'reasoning' && part.text)) return message;
  return {
    ...message,
    parts: message.parts.map((part) =>
      part.type === 'reasoning' ? { type: 'reasoning' as const, text: '' } : part,
    ),
  };
}

export function streamMessageFingerprint(message: ChatMessage): string {
  const parts = (message.parts ?? [])
    .map((part) => {
      if (part.type === 'text') return `t:${part.text.length}`;
      if (part.type === 'reasoning') return 'r';
      return `g:${part.results.map((step) => `${step.id}:${step.finishedAt ?? ''}:${step.output?.text.length ?? 0}:${step.output?.text.slice(-16) ?? ''}:${step.output?.isError ? 1 : 0}`).join(',')}`;
    })
    .join('|');
  return `${parts}#${message.content.length}#${message.stopped ? 1 : 0}`;
}

function usageOf(entry: Live | undefined): ContextUsageView | null {
  // Pi 只统计已保存的记录，随完整快照刷新即可。
  return entry ? contextUsageView(entry.session.getSessionStats(), entry.compactedTokens) : null;
}

/** Pi 会话统计 → 上下文用量。压缩后下次回复前 Pi 给不出用量（tokens 为 null），用 compactedTokens 估计顶上。 */
export function contextUsageView(
  stats: Pick<ReturnType<AgentSession['getSessionStats']>, 'contextUsage' | 'tokens'>,
  compactedTokens?: number,
): ContextUsageView | null {
  const usage = stats.contextUsage;
  if (!usage) return null;
  const estimate =
    usage.tokens === null && compactedTokens !== undefined && usage.contextWindow > 0
      ? {
          tokens: compactedTokens,
          percent: (compactedTokens / usage.contextWindow) * 100,
          estimated: true,
        }
      : null;
  // 缓存命中率取本会话累计（含已压缩或被分支抛弃的历史）；提供商不上报缓存时恒为 0，
  // 会被读成「一次没命中」，所以仅在出现过缓存读写时才带这两个字段。
  const { input, cacheRead, cacheWrite } = stats.tokens;
  return {
    tokens: usage.tokens,
    contextWindow: usage.contextWindow,
    percent: usage.percent,
    ...estimate,
    ...(cacheRead + cacheWrite > 0 ? { inputTokens: input, cachedTokens: cacheRead } : {}),
  };
}

function modelView(choice: ModelChoice) {
  if (choice.kind === 'ready')
    return {
      configured: true,
      providerId: choice.selection.provider.id,
      providerName: choice.selection.provider.name,
      model: choice.selection.model,
      modelUnavailable: false,
      effortLevels: choice.effortLevels,
      effort: choice.selection.effort,
    };
  if (choice.kind === 'unavailable')
    return {
      configured: true,
      providerId: choice.providerId,
      providerName: choice.providerName,
      model: choice.model,
      modelUnavailable: true,
      effortLevels: [],
      effort: choice.effort,
    };
  return {
    configured: false,
    providerId: null,
    providerName: null,
    model: '',
    modelUnavailable: false,
    effortLevels: [],
    effort: null,
  };
}

export function snapshot(id: string): WorkspaceChat {
  const entry = live.get(id);
  const meta = row(id);
  let choice: ModelChoice = { kind: 'none' };
  try {
    choice = modelChoice(meta);
  } catch {
    // 凭据不可读时只显示未配置状态。
  }
  let cwd: string | null = entry?.cwd ?? null;
  try {
    cwd ??= sessionCwd(meta.project_id, meta.cwd);
  } catch {
    // 项目目录缺失：快照照常展示历史，发送时由会话运行层报出具体错误。
  }
  return {
    sessionId: id,
    projectId: meta.project_id,
    cwd,
    ...modelView(choice),
    contextUsage: usageOf(entry),
    messages: entry
      ? entry.run
        ? entry.run.reply.snapshot()
        : storedMessages(entry.session.sessionManager, meta.sidechat_start)
      : readMessages(meta.file, meta.sidechat_start),
    running: Boolean(entry?.run),
    activeTool: entry?.run?.reply.activeTool,
    compacting: entry?.session.isCompacting ?? false,
    queued: queuedTexts(entry?.session.getSteeringMessages() ?? []),
    tasks: runningTasks(id),
    ...(meta.parent_id && meta.sidechat_start
      ? { sidechat: { parentId: meta.parent_id, title: meta.title } }
      : meta.parent_id
        ? { subagent: { parentId: meta.parent_id, description: meta.title } }
        : { subagents: listChildSessions(id, 'subagent') }),
  };
}

export function publish(id: string) {
  emit(agentContract, 'session-update', { sessionId: id, chat: snapshot(id) });
}
