// Agent 生命周期钩子注册表：解耦 Pi 扩展事件，为可观测性、工具守卫、变更追踪与模块扩展提供统一入口。
import { createLogger } from '../observability';

const hookLog = createLogger('agent.hook');

export type HookSessionKind = 'main' | 'subagent' | 'sidechat';

export interface HookFileOps {
  stat(
    path: string,
  ): Promise<{ exists: boolean; directory: boolean; size: number; modifiedAt: number }>;
  readFile(path: string): Promise<Buffer>;
}

export interface AgentHookContextBase {
  sessionId?: string;
  turnId?: string;
  /** 子 Agent 运行时指向父会话与父轮次，用于把子任务改动归并到父轮次。 */
  rootSessionId?: string;
  rootTurnId?: string;
  kind: HookSessionKind;
  cwd: string;
  isRemote: boolean;
}

export interface TurnStartHookContext extends AgentHookContextBase {
  sessionId: string;
  turnId: string;
  startedAt: string;
  model?: string;
  providerId?: string;
  attachments: number;
  replaceLastUser: boolean;
}

export interface TurnEndHookContext extends AgentHookContextBase {
  sessionId: string;
  turnId: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: 'completed' | 'failed' | 'stopped';
  stopReason?: string;
  errorMessage?: string;
  error?: unknown;
  changesError?: string;
  steerCount: number;
  orphanedSteers: number;
  lostNotices: number;
}

export interface PreToolUseHookContext extends AgentHookContextBase {
  toolName: string;
  toolCallId: string;
  parentToolCallId?: string;
  input: Record<string, unknown>;
  mapToolPath?: (absolutePath: string) => string;
  remoteFiles?: HookFileOps;
}

export interface PreToolUseHookResult {
  block?: boolean;
  reason?: string;
  terminate?: boolean;
}

export interface ToolBlockedHookContext extends PreToolUseHookContext {
  hookId: string;
  reason?: string;
}

export interface PostToolUseHookContext extends AgentHookContextBase {
  toolName: string;
  toolCallId: string;
  parentToolCallId?: string;
  input: Record<string, unknown>;
  content: unknown[];
  details: unknown;
  structuredContent?: unknown;
  isError: boolean;
  durationMs?: number;
  mapToolPath?: (absolutePath: string) => string;
  remoteFiles?: HookFileOps;
}

export interface PostToolUseHookResult {
  content?: unknown[];
  details?: unknown;
  structuredContent?: unknown;
  isError?: boolean;
}

export interface LlmUsageSnapshot {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning?: number;
  totalTokens: number;
}

export interface LlmRequestStartHookContext {
  requestId: string;
  sessionId?: string;
  turnId?: string;
  kind?: HookSessionKind;
  provider: string;
  model: string;
  api: string;
  compacting: boolean;
  messageCount: number;
}

export interface LlmRequestEndHookContext {
  requestId: string;
  sessionId?: string;
  turnId?: string;
  kind?: HookSessionKind;
  provider: string;
  model: string;
  api: string;
  compacting: boolean;
  durationMs: number;
  httpStatus?: number;
  responseMs?: number;
  responseHeaders?: Record<string, string>;
  responseId?: string;
  responseModel?: string;
  stopReason?: string;
  rawStopReason?: string;
  errorMessage?: string;
  usage?: LlmUsageSnapshot;
  error?: unknown;
}

export interface AgentHook {
  /** 唯一标识；重复注册相同 id 会覆盖旧处理函数。 */
  id: string;
  /** 越小越先执行，默认 100。 */
  priority?: number;
  /** 仅匹配指定工具名（仅影响 preToolUse / postToolUse / toolBlocked）；省略则匹配全部。 */
  tools?: readonly string[];
  turnStart?: (ctx: TurnStartHookContext) => Promise<void> | void;
  turnEnd?: (ctx: TurnEndHookContext) => Promise<void> | void;
  preToolUse?: (
    ctx: PreToolUseHookContext,
  ) => Promise<PreToolUseHookResult | void> | PreToolUseHookResult | void;
  postToolUse?: (
    ctx: PostToolUseHookContext,
  ) => Promise<PostToolUseHookResult | void> | PostToolUseHookResult | void;
  toolBlocked?: (ctx: ToolBlockedHookContext) => Promise<void> | void;
  llmRequestStart?: (ctx: LlmRequestStartHookContext) => Promise<void> | void;
  llmRequestEnd?: (ctx: LlmRequestEndHookContext) => Promise<void> | void;
}

const registry = new Map<string, AgentHook>();

export function registerAgentHook(hook: AgentHook): () => void {
  registry.set(hook.id, hook);
  return () => {
    if (registry.get(hook.id) === hook) registry.delete(hook.id);
  };
}

export function listAgentHooks(): readonly Pick<AgentHook, 'id' | 'priority' | 'tools'>[] {
  return [...registry.values()]
    .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100))
    .map(({ id, priority, tools }) => ({
      id,
      priority: priority ?? 100,
      ...(tools ? { tools: [...tools] } : {}),
    }));
}

function orderedHooks(scoped?: readonly AgentHook[]): AgentHook[] {
  const merged = new Map<string, AgentHook>(registry);
  if (scoped) {
    for (const hook of scoped) merged.set(hook.id, hook);
  }
  return [...merged.values()].sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
}

function matchesTool(hook: AgentHook, toolName: string): boolean {
  return !hook.tools || hook.tools.length === 0 || hook.tools.includes(toolName);
}

function logHookError(
  hookId: string,
  event: string,
  error: unknown,
  meta: { sessionId?: string; turnId?: string; toolCallId?: string; parentToolCallId?: string },
) {
  hookLog.warn('hook.failed', {
    sessionId: meta.sessionId,
    turnId: meta.turnId,
    toolCallId: meta.toolCallId,
    parentToolCallId: meta.parentToolCallId,
    error,
    data: { hookId, event },
  });
}

export async function runTurnStartHooks(
  ctx: TurnStartHookContext,
  scoped?: readonly AgentHook[],
): Promise<void> {
  for (const hook of orderedHooks(scoped)) {
    if (!hook.turnStart) continue;
    try {
      await hook.turnStart(ctx);
    } catch (error) {
      logHookError(hook.id, 'turnStart', error, ctx);
    }
  }
}

export async function runTurnEndHooks(
  ctx: TurnEndHookContext,
  scoped?: readonly AgentHook[],
): Promise<void> {
  for (const hook of orderedHooks(scoped)) {
    if (!hook.turnEnd) continue;
    try {
      await hook.turnEnd(ctx);
    } catch (error) {
      logHookError(hook.id, 'turnEnd', error, ctx);
    }
  }
}

export async function runPreToolUseHooks(
  ctx: PreToolUseHookContext,
  scoped?: readonly AgentHook[],
): Promise<{ block?: true; reason?: string; terminate?: boolean; hookId?: string }> {
  const hooks = orderedHooks(scoped);
  for (const hook of hooks) {
    if (!hook.preToolUse || !matchesTool(hook, ctx.toolName)) continue;
    try {
      const result = await hook.preToolUse(ctx);
      if (result?.block) {
        const blockedCtx: ToolBlockedHookContext = {
          ...ctx,
          hookId: hook.id,
          reason: result.reason,
        };
        for (const listener of hooks) {
          if (!listener.toolBlocked || !matchesTool(listener, ctx.toolName)) continue;
          try {
            await listener.toolBlocked(blockedCtx);
          } catch (error) {
            logHookError(listener.id, 'toolBlocked', error, ctx);
          }
        }
        return {
          block: true,
          reason: result.reason,
          terminate: result.terminate,
          hookId: hook.id,
        };
      }
    } catch (error) {
      logHookError(hook.id, 'preToolUse', error, ctx);
    }
  }
  return {};
}

export async function runPostToolUseHooks(
  ctx: PostToolUseHookContext,
  scoped?: readonly AgentHook[],
): Promise<PostToolUseHookResult | undefined> {
  let patch: PostToolUseHookResult | undefined;
  let current = ctx;
  for (const hook of orderedHooks(scoped)) {
    if (!hook.postToolUse || !matchesTool(hook, current.toolName)) continue;
    try {
      const result = await hook.postToolUse(current);
      if (!result) continue;
      patch = { ...patch, ...result };
      current = {
        ...current,
        ...(result.content !== undefined ? { content: result.content } : {}),
        ...(result.details !== undefined ? { details: result.details } : {}),
        ...(result.structuredContent !== undefined
          ? { structuredContent: result.structuredContent }
          : {}),
        ...(result.isError !== undefined ? { isError: result.isError } : {}),
      };
    } catch (error) {
      logHookError(hook.id, 'postToolUse', error, current);
    }
  }
  return patch;
}

export async function runLlmRequestStartHooks(
  ctx: LlmRequestStartHookContext,
  scoped?: readonly AgentHook[],
): Promise<void> {
  for (const hook of orderedHooks(scoped)) {
    if (!hook.llmRequestStart) continue;
    try {
      await hook.llmRequestStart(ctx);
    } catch (error) {
      logHookError(hook.id, 'llmRequestStart', error, ctx);
    }
  }
}

export async function runLlmRequestEndHooks(
  ctx: LlmRequestEndHookContext,
  scoped?: readonly AgentHook[],
): Promise<void> {
  for (const hook of orderedHooks(scoped)) {
    if (!hook.llmRequestEnd) continue;
    try {
      await hook.llmRequestEnd(ctx);
    } catch (error) {
      logHookError(hook.id, 'llmRequestEnd', error, ctx);
    }
  }
}
