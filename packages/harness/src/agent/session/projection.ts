// Pi 的消息与会话状态映射为界面的 WorkspaceChat。
import { existsSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type {
  AgentSession,
  AgentSessionEvent,
  SessionManager,
} from '@earendil-works/pi-coding-agent';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { ImageContent, TextContent, ToolResultMessage } from '@earendil-works/pi-ai';
import { z } from 'zod';
import { emit } from '@dela-agent/platform/ports';
import {
  agentChildToolResultSchema,
  agentContract,
  agentToolOutputSchema,
  type AgentChildToolResult,
  type AgentToolResult,
  type ContextUsageView,
  type TaskNoticeDetails,
  type WorkspaceChat,
} from '@dela-agent/platform/protocol/agent';
import { runningTasks } from '../tasks';
import { live, type Live } from './live';
import { modelChoice, requirePiSync, row, sessionCwd, type ModelChoice } from './store';
import {
  messageMetadata,
  readUserMessage,
  splitMeta,
  textOf,
  withUserMetadata,
} from './message-meta';

export { encodeMeta, splitMeta, textOf } from './message-meta';

type ChatMessage = WorkspaceChat['messages'][number];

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

const recordedChild = agentChildToolResultSchema.partial({ id: true, input: true }).extend({
  arguments: z.unknown().optional(),
  args: z.unknown().optional(),
  status: z.string().optional(),
  outcomeUnknown: z.boolean().optional(),
  durationMs: z.number().optional(),
  isError: z.boolean().optional(),
  error: z.string().optional(),
  outputPreview: z.string().optional(),
  output: z.union([z.string(), agentToolOutputSchema]).optional(),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordedChildren(message: ToolResultMessage): AgentChildToolResult[] {
  const { nestedCalls } = message;
  const details = isRecord(message.details) ? message.details : undefined;
  const ptc = isRecord(details?.ptc) ? details.ptc : undefined;
  const sources = [
    ptc?.childCalls,
    ptc?.child_calls,
    Array.isArray(nestedCalls) ? nestedCalls : nestedCalls?.calls,
    details?.calls,
  ];
  for (const calls of sources) {
    if (!Array.isArray(calls)) continue;
    const children: AgentChildToolResult[] = [];
    for (const [index, value] of calls.entries()) {
      const call = recordedChild.safeParse(value).data;
      if (!call) continue;
      const { status, durationMs, output, error } = call;
      const outcomeUnknown = status === 'unfinished' || call.outcomeUnknown;
      const details = typeof output === 'object' && isRecord(output.details) ? output.details : {};
      const failed = call.isError || status === 'error' || status === 'failed' || error;
      children.push({
        id: call.id ?? `${message.toolCallId}/${index + 1}`,
        name: call.name,
        input: call.input ?? call.args ?? call.arguments ?? null,
        ...(call.startedAt !== undefined ? { startedAt: call.startedAt } : {}),
        ...(call.finishedAt !== undefined ? { finishedAt: call.finishedAt } : {}),
        output: {
          text: typeof output === 'string' ? output : (error ?? call.outputPreview ?? ''),
          ...(typeof output === 'object' ? output : {}),
          ...(status || outcomeUnknown !== undefined || durationMs !== undefined
            ? { details: { ...details, status, outcomeUnknown, durationMs } }
            : {}),
          ...(failed ? { isError: true } : {}),
        },
      });
    }
    if (children.length) return children;
  }
  return [];
}

function startsTurn(message: AgentMessage) {
  return (
    message.role === 'user' ||
    (message.role === 'custom' &&
      message.customType === TASK_NOTICE &&
      (message.details as TaskNoticeDetails).turnId)
  );
}

function enqueue<T>(queues: Map<string, T[]>, id: string, item: T) {
  const queue = queues.get(id);
  if (queue) queue.push(item);
  else queues.set(id, [item]);
}

// 流式增量只属于最后一轮，旧轮次可能复用同一个调用编号。
export function projectMessages(
  messages: AgentMessage[],
  pending?: Map<string, AgentToolResult[]>,
  running = false,
  entryIds?: (string | undefined)[],
): ChatMessage[] {
  const out: ChatMessage[] = [];
  let reply: ChatMessage | null = null;
  let lastUserAt = 0;
  let lastTurnId: string | undefined;
  const results = new Map<string, AgentToolResult[]>();
  const start = pending ? messages.findLastIndex(startsTurn) : messages.length;
  const streamedSteps = new Map(pending && [...pending].map(([id, steps]) => [id, steps.slice()]));
  for (const [index, message] of messages.entries()) {
    const entryId = entryIds?.[index];
    if (startsTurn(message)) results.clear();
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
          const streamed = index >= start && streamedSteps.get(block.id)?.shift();
          const step: AgentToolResult = streamed
            ? { ...streamed }
            : {
                id: block.id,
                name: block.name,
                input: block.arguments,
              };
          enqueue(results, block.id, step);
          const last = reply.parts!.at(-1);
          if (last?.type === 'tools') last.results.push(step);
          else reply.parts!.push({ type: 'tools', results: [step] });
          reply.toolResults!.push(step);
        }
      }
      if (message.stopReason === 'aborted') reply.stopped = true;
      if (message.stopReason === 'error') {
        reply.interrupted = true;
        const notice = `本次执行中断：${message.errorMessage ?? '未知错误'}`;
        reply.parts!.push({ type: 'text', text: notice });
      }
      reply.finishedAt = message.timestamp + (message.durationMs ?? 0);
      if (entryId) reply.entryId = entryId;
    } else if (message.role === 'toolResult') {
      const step = results.get(message.toolCallId)?.shift();
      if (step) {
        step.output = { ...toolOutput(message), ...(message.isError ? { isError: true } : {}) };
        step.finishedAt = message.timestamp;
        if (
          !step.children?.length ||
          step.children.some((child) => child.finishedAt === undefined) ||
          (isRecord(message.details) && isRecord(message.details.ptc))
        ) {
          const children = recordedChildren(message);
          if (children.length) {
            const streamed = new Map<string, AgentChildToolResult[]>();
            for (const child of step.children ?? []) enqueue(streamed, child.id, child);
            step.children = children.map((child) => {
              const liveChild = streamed.get(child.id)?.shift();
              return liveChild?.finishedAt !== undefined && liveChild.output
                ? { ...liveChild, output: { ...liveChild.output, details: child.output?.details } }
                : child;
            });
          }
        }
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
  // 一轮可穿插多次工具调用，等所有片段归入回复后只拼接一次正文。
  for (const message of out) {
    if (message.parts?.length)
      message.content = message.parts
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n\n');
  }
  const last = out.at(-1);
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
function branchMessages(manager: Pick<SessionManager, 'getBranch'>) {
  const { sessionEntryToContextMessages } = requirePiSync();
  const branch = manager.getBranch();
  const metadata = messageMetadata(branch);
  return branch.flatMap((entry) =>
    sessionEntryToContextMessages(entry).map((message) => ({
      message: withUserMetadata(message, metadata.get(entry.id)),
      entryId: entry.type === 'message' ? entry.id : undefined,
    })),
  );
}

function storedMessages(manager: Pick<SessionManager, 'getBranch'>): ChatMessage[] {
  const branch = branchMessages(manager);
  return projectMessages(
    branch.map(({ message }) => message),
    undefined,
    false,
    branch.map(({ entryId }) => entryId),
  );
}

/** 运行中的分支：Pi 先通知再落盘，上下文比已落盘的上下文多出的尾部就是还没写入的消息。 */
export function liveMessages(session: AgentSession): AgentMessage[] {
  const manager = session.sessionManager;
  const unsaved = session.messages.slice(manager.buildSessionProjection().messages.length);
  return [...branchMessages(manager).map(({ message }) => message), ...unsaved];
}

/** 流式更新只重新投影最后一轮，保留本轮已有的多次回复和工具结果。 */
export function createReplyStream(session: AgentSession, read = () => liveMessages(session)) {
  const steps = new Map<string, AgentToolResult[]>();
  let runningTools: {
    step: AgentToolResult;
    parent?: AgentToolResult;
    parentToolCallId?: string;
    active: boolean;
  }[] = [];
  let streamedAt = 0;
  let leaf: string | null | undefined;
  let lastMessage: AgentMessage | undefined;
  let turn: AgentMessage[] = [];

  function refresh() {
    const messages = read();
    const start = messages.findLastIndex(startsTurn);
    turn = messages.slice(Math.max(0, start));
    leaf = session.sessionManager.getLeafId();
    lastMessage = session.messages.at(-1);
    return messages;
  }

  return {
    get activeTool() {
      return runningTools.findLast((run) => run.active)?.step.name;
    },
    trackTool(event: AgentSessionEvent) {
      if (event.type === 'tool_execution_start') {
        const step: AgentToolResult = {
          id: event.toolCallId,
          name: event.toolName,
          input: event.args,
          startedAt: Date.now(),
        };
        const { parentToolCallId } = event;
        let parent: AgentToolResult | undefined;
        if (parentToolCallId !== undefined) {
          // Pi 把多层子调用记在最外层工具下。父编号重号时等有序结果确定归属。
          const owners = runningTools.filter((run) => run.step.id === parentToolCallId);
          if (owners.length === 1) {
            const owner = owners[0]!;
            parent = owner.parent ?? owner.step;
            (parent.children ??= []).push(step);
          }
        } else {
          enqueue(steps, step.id, step);
        }
        runningTools.push({ step, parent, parentToolCallId, active: true });
        return;
      }
      if (event.type !== 'tool_execution_update' && event.type !== 'tool_execution_end') return;
      const candidates = runningTools.filter(
        (run) =>
          run.step.id === event.toolCallId && run.parentToolCallId === event.parentToolCallId,
      );
      if (event.type === 'tool_execution_update') {
        const matches =
          candidates.length === 1
            ? candidates
            : candidates.filter(
                ({ step }) =>
                  step.name === event.toolName && isDeepStrictEqual(step.input, event.args),
              );
        if (matches.length === 1) matches[0]!.step.output = toolOutput(event.partialResult ?? {});
        return;
      }
      const group = candidates.filter(({ step }) => step.name === event.toolName);
      const ended = group.find((run) => run.active);
      if (!ended) return;
      // 结束事件没有参数。重号并行时只扣减运行数量，等 Pi 按调用顺序交付结果。
      ended.active = false;
      if (group.some((run) => run.active)) return;
      runningTools = runningTools.filter((run) => !group.includes(run));
      if (group.length > 1) return;
      const { step } = ended;
      step.output = {
        ...toolOutput(event.result ?? {}),
        ...(event.isError ? { isError: true } : {}),
      };
      step.finishedAt = Date.now();
    },
    snapshot: () => projectMessages(refresh(), steps, true),
    update() {
      const now = Date.now();
      if (now - streamedAt < 100) return;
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

function readMessages(id: string): ChatMessage[] {
  const file = row(id).file;
  if (!existsSync(file)) return [];
  try {
    const { SessionManager } = requirePiSync();
    return storedMessages(SessionManager.open(file));
  } catch {
    return [];
  }
}

/** 工具图片随完整快照发送，避免在每帧增量中重复传输。 */
function withoutToolImages(message: ChatMessage): ChatMessage {
  const strip = (step: AgentToolResult): AgentToolResult => {
    if (step.children?.some((child) => child.output?.image))
      step = { ...step, children: step.children.map(strip) };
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
        : storedMessages(entry.session.sessionManager)
      : readMessages(id),
    running: Boolean(entry?.run),
    runId: entry?.run?.id,
    activeTool: entry?.run?.reply.activeTool,
    compacting: entry?.session.isCompacting ?? false,
    queued: queuedTexts(entry?.session.getSteeringMessages() ?? []),
    tasks: runningTasks(id),
    ...(meta.parent_id ? { subagent: { parentId: meta.parent_id, description: meta.title } } : {}),
  };
}

export function publish(id: string) {
  emit(agentContract, 'session-update', { sessionId: id, chat: snapshot(id) });
}
