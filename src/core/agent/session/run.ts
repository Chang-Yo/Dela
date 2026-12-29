import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { AgentSession, AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import {
  agentContract,
  type ChatAskInput,
  type ChatQueuedDraft,
  type RunStatus,
  type TaskNoticeDetails,
  type WorkspaceChat,
} from '../../protocol/agent';
import { emit, hostPorts } from '../../ports';
import { createLogger } from '../../observability';
import { remoteBackend } from '../../remote/operations';
import * as changes from '../changes';
import { agentEnvironment, sessionSkillOptions } from '../environment';
import { readLegacyChatImages } from '../../protocol/chat-input';
import { chatAttachmentView, releaseChatAttachments } from '../media';
import { createSessionObserver, type ObservedSessionKind } from '../observe';
import { loadSessionContext, openPiSession, rewindLastUser } from '../pi';
import titlePrompt from '../prompts/title.md?raw';
import { subagentTools, type SubagentResult } from '../subagent';
import {
  backgroundTools,
  stopAllTasks,
  takeInitialPrompt,
  type TaskNotice,
  type TaskParent,
} from '../tasks';
import { live, visibleBranch, type Live, type Run } from './live';
import {
  encodeMeta,
  createReplyStream,
  liveMessages,
  publish,
  queuedTexts,
  snapshot,
  streamMessageFingerprint,
  stripStreamReasoning,
  TASK_NOTICE,
} from './projection';
import { composePrompt, promptSources } from './prompt';
import { messageMetadata, readUserMessage } from './message-meta';
import {
  isRemoteSession,
  readySelection,
  row,
  sessionCwd,
  storeActivity,
  storeGeneratedTitle,
  storeModel,
  storeSessionFile,
  storeTitle,
} from './store';

const sessionLog = createLogger('agent.session');
const turnLog = createLogger('agent.turn');

export async function sessionSkills(id: string) {
  const meta = row(id);
  const cwd = sessionCwd(meta.project_id, meta.cwd);
  const remote = meta.project_id ? hostPorts().projects.remoteOf(meta.project_id) : null;
  const { skills } = await loadSessionContext({ cwd, ...sessionSkillOptions(remote?.target) });
  return skills.map(({ name, description }) => ({ name, description }));
}

export async function ensureLive(id: string): Promise<Live> {
  const existing = live.get(id);
  if (existing) return existing;
  const startedAt = Date.now();
  const meta = row(id);
  const choice = readySelection(meta);
  if (meta.sidechat_start && !existsSync(meta.file)) throw new Error('找不到旁问记录');
  const { selection } = choice;
  // 沿用来的选择在会话开始使用时写下，之后别的会话换模型不再影响它。
  if (!choice.stored) storeModel(id, selection.provider.id, selection.model, selection.effort);
  const cwd = sessionCwd(meta.project_id, meta.cwd);
  const options = await agentEnvironment().sessionOptions(meta.project_id, cwd);
  const delegates = !meta.parent_id;
  const remote = meta.project_id ? hostPorts().projects.remoteOf(meta.project_id) : null;
  const sessionKind: ObservedSessionKind = meta.parent_id
    ? meta.sidechat_start
      ? 'sidechat'
      : 'subagent'
    : 'main';
  const parent: TaskParent = {
    id,
    publish: () => publish(id),
    deliver: (notice) => deliverTaskNotice(id, notice, true),
  };
  let opened;
  try {
    opened = await openPiSession({
      sessionId: id,
      getTurnId: () => live.get(id)?.run?.id,
      cwd,
      file: existsSync(meta.file) ? meta.file : undefined,
      selection,
      ...options,
      ...(delegates
        ? {
            customTools: [
              ...options.customTools,
              ...(await backgroundTools(
                parent,
                cwd,
                options.shellPath,
                options.commandPrefix,
                remote && remoteBackend(remote.target),
              )),
              ...(options.disabledTools.includes('task')
                ? []
                : subagentTools(parent, cwd, runSubagent)),
            ],
          }
        : {}),
      ...(meta.parent_id ? { parentSession: row(meta.parent_id).file } : {}),
      beforeTool: () => live.get(id)?.run?.captured,
    });
  } catch (error) {
    sessionLog.error('session.open_failed', {
      sessionId: id,
      durationMs: Date.now() - startedAt,
      error,
      data: {
        kind: sessionKind,
        isRemote: Boolean(remote),
        provider: selection.provider.id,
        model: selection.model,
      },
    });
    throw error;
  }
  const { session, refreshContext } = opened;
  if (session.sessionFile && session.sessionFile !== meta.file)
    storeSessionFile(id, session.sessionFile);
  const entry: Live = {
    session,
    refreshContext,
    cwd,
    providerId: selection.provider.id,
    sidechatStart: meta.sidechat_start,
    unsubscribe: () => {},
  };
  const observe = createSessionObserver(id, () => entry.run?.id, sessionKind);
  entry.unsubscribe = session.subscribe((event) => {
    observe(event);
    onEvent(id, entry, event);
  });
  live.set(id, entry);
  sessionLog.info('session.open', {
    sessionId: id,
    durationMs: Date.now() - startedAt,
    data: {
      kind: sessionKind,
      isRemote: Boolean(remote),
      resumed: Boolean(meta.file && existsSync(meta.file)),
      provider: selection.provider.id,
      model: selection.model,
      effort: selection.effort,
    },
  });
  return entry;
}

export function disposeLive(id: string, entry: Live): void {
  lastStreamFingerprints.delete(id);
  entry.unsubscribe();
  live.delete(id);
  entry.session.dispose();
  sessionLog.info('session.dispose', { sessionId: id, data: { stale: Boolean(entry.stale) } });
}

export async function shutdownSessions(timeoutMs: number): Promise<void> {
  const tasks = stopAllTasks();
  for (const [id, entry] of [...live]) {
    if (entry.run) entry.run.cancelled = true;
    disposeLive(id, entry);
  }
  await Promise.race([tasks, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
}

export function hasLiveSessions(): boolean {
  return live.size > 0;
}

/** 模型或能力配置改变：空闲实例立即丢弃，运行中的轮末丢弃，下次使用时按新配置重建。
 *  给了 providerId 就只处理用这个提供商的会话。 */
export function invalidateSessions(providerId?: string) {
  let disposed = 0;
  let markedStale = 0;
  for (const [id, entry] of [...live]) {
    if (providerId && entry.providerId !== providerId) continue;
    // 压缩也算忙：此时丢弃会话会中止压缩（dispose 里的 abortCompaction）。
    if (!entry.run && !entry.session.isCompacting) {
      disposeLive(id, entry);
      disposed++;
    } else {
      entry.stale = true;
      markedStale++;
    }
  }
  if (disposed || markedStale) {
    sessionLog.info('session.invalidate', {
      data: { providerId, disposed, markedStale },
    });
  }
}

const generatedTitle = z.strictObject({ title: z.string().trim().min(1).max(60) });

async function generateSessionTitle(
  id: string,
  session: AgentSession,
  text: string,
  fallback: string,
) {
  if (!session.model) return;
  const reply = await session.modelRuntime.completeSimple(
    session.model,
    {
      systemPrompt: titlePrompt.trim(),
      messages: [
        { role: 'user', content: Array.from(text).slice(0, 1000).join(''), timestamp: Date.now() },
      ],
    },
    {
      fetch: hostPorts().network.fetch,
      maxTokens: 256,
      maxRetries: 0,
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (reply.stopReason !== 'stop') return;
  const json = reply.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('');
  const { title } = generatedTitle.parse(JSON.parse(json));
  const changed = storeGeneratedTitle(id, fallback, title.replace(/\s+/g, ' '));
  if (changed) emit(agentContract, 'session-title-changed', changed);
}

const pendingPublishes = new Set<string>();

function schedulePublish(id: string) {
  if (pendingPublishes.has(id)) return;
  pendingPublishes.add(id);
  queueMicrotask(() => {
    pendingPublishes.delete(id);
    const entry = live.get(id);
    if (!entry) return;
    touch(id, entry);
    publish(id);
  });
}

function onEvent(id: string, entry: Live, event: AgentSessionEvent) {
  const reply = entry.run?.reply;
  switch (event.type) {
    case 'message_start':
      // 主请求收到响应后才生成标题，避免标题抢先占用模型额度。失败时保留首句。
      if (event.message.role === 'assistant' && entry.run?.pendingTitle) {
        const { text, fallback } = entry.run.pendingTitle;
        entry.run.pendingTitle = undefined;
        if (event.message.stopReason !== 'error' && event.message.stopReason !== 'aborted') {
          const titleStartedAt = Date.now();
          void generateSessionTitle(id, entry.session, text, fallback).then(
            () =>
              sessionLog.debug('title.generated', {
                sessionId: id,
                durationMs: Date.now() - titleStartedAt,
              }),
            (error: unknown) => sessionLog.warn('title.failed', { sessionId: id, error }),
          );
        }
      }
      break;
    case 'tool_execution_start':
      reply?.trackTool(event);
      if (event.parentToolCallId) {
        stream(id, entry);
        break;
      }
      runEvent(id, 'running', reply?.activeTool);
      stream(id, entry, true);
      break;
    case 'tool_execution_end':
      reply?.trackTool(event);
      if (event.parentToolCallId) {
        stream(id, entry);
        break;
      }
      runEvent(id, 'running', reply?.activeTool);
      if (event.toolName === 'task') schedulePublish(id);
      else stream(id, entry, true);
      break;
    case 'tool_execution_update':
      if (event.parentToolCallId || event.toolName === 'run_code') break;
      reply?.trackTool(event);
      if (event.toolName === 'task') schedulePublish(id);
      else stream(id, entry);
      break;
    case 'message_update':
      stream(id, entry);
      break;
    case 'compaction_end':
      if (event.result?.estimatedTokensAfter !== undefined)
        entry.compactedTokens = event.result.estimatedTokensAfter;
      touch(id, entry);
      publish(id);
      break;
    case 'message_end':
      schedulePublish(id);
      break;
    case 'compaction_start':
      touch(id, entry);
      publish(id);
      break;
    case 'queue_update':
      emit(agentContract, 'queue', {
        sessionId: id,
        queued: queuedTexts(event.steering),
      });
      break;
  }
}

const lastStreamFingerprints = new Map<string, string>();

function stream(id: string, entry: Live, immediate = false) {
  const raw = entry.run?.reply.update(immediate);
  if (!raw) return;
  const message = stripStreamReasoning(raw);
  const fingerprint = `${entry.run?.reply.activeTool ?? ''}|${streamMessageFingerprint(message)}`;
  if (!immediate && lastStreamFingerprints.get(id) === fingerprint) return;
  lastStreamFingerprints.set(id, fingerprint);
  emit(agentContract, 'session-stream', {
    sessionId: id,
    message,
    activeTool: entry.run?.reply.activeTool,
  });
}

function touch(id: string, entry: Live) {
  const count = entry.sidechatStart
    ? visibleBranch(entry.session.sessionManager.getBranch(), entry.sidechatStart).filter(
        (item) => item.type === 'message' && item.message.role === 'user',
      ).length
    : entry.session.messages.filter((m) => m.role === 'user').length;
  storeActivity(id, count);
}

function runEvent(
  sessionId: string,
  status: RunStatus,
  activeTool?: string,
  finishedRunId?: string,
  changesError?: string,
) {
  const entry = live.get(sessionId);
  emit(agentContract, 'run-event', {
    sessionId,
    runId: finishedRunId ?? entry?.run?.id ?? '',
    status,
    activeTool,
    ...(changesError ? { changesError } : {}),
  });
}

export async function runSubagent(
  id: string,
  prompt: string,
  signal: AbortSignal | undefined,
): Promise<SubagentResult> {
  const entry = await ensureLive(id);
  if (entry.run || entry.session.isCompacting)
    throw new Error('这个子 Agent 还在运行，等它结束再续接');
  if (signal?.aborted) return { status: 'stopped', reply: null };
  const turnId = randomUUID();
  const priorCount = entry.session.messages.length;
  const stop = () => cancelRun(id);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const status = await runTurn(id, entry, turnId, [], () => {
      const body = takeInitialPrompt(id, prompt);
      return entry.session.prompt(`${encodeMeta({ turnId, body })}${body}`);
    });
    const last = entry.session.messages.slice(priorCount).findLast((m) => m.role === 'assistant');
    if (last?.role !== 'assistant') return { status, reply: null };
    const reply = last.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('\n\n')
      .trim();
    return {
      status,
      reply: reply || null,
      ...(last.stopReason === 'error' ? { error: last.errorMessage ?? '未知错误' } : {}),
    };
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

/** 停止时先撤回还没送达的插队消息，与 Pi 终端界面一致：它们回到输入框，不随本轮丢掉。 */
export function cancelRun(id: string): ChatQueuedDraft | null {
  const entry = live.get(id);
  const turnId = entry?.run?.id;
  const queued = entry?.run ? queuedDraft(takeSteers(entry, entry.run)) : null;
  if (entry?.run) entry.run.cancelled = true;
  sessionLog.info('run.cancel', { sessionId: id, turnId, data: { hadActiveRun: Boolean(turnId) } });
  void entry?.session.abort();
  return queued;
}

export function withdrawQueued(id: string): ChatQueuedDraft | null {
  const entry = live.get(id);
  if (!entry?.run) return null;
  const draft = queuedDraft(takeSteers(entry, entry.run));
  for (const notice of undeliveredNotices(entry, entry.run))
    void entry.session.sendCustomMessage(noticeMessage(notice));
  sessionLog.debug('run.withdraw_queued', { sessionId: id, turnId: entry.run.id });
  return draft;
}

const noticeMessage = (notice: TaskNotice) => ({
  customType: TASK_NOTICE,
  content: notice.text,
  display: true,
  details: notice.details,
});

function undeliveredNotices(entry: Live, run: Run): TaskNotice[] {
  const delivered = new Set(
    entry.session.messages.flatMap((message) =>
      message.role === 'custom' && message.customType === TASK_NOTICE
        ? [(message.details as TaskNoticeDetails).noticeId]
        : [],
    ),
  );
  for (const item of entry.session.sessionManager.getBranch()) {
    if (item.type === 'custom_message' && item.customType === TASK_NOTICE)
      delivered.add((item.details as TaskNoticeDetails).noticeId);
  }
  return run.notices.filter((notice) => !delivered.has(notice.details.noticeId));
}

/** 后台任务结束的通知：运行中插进本轮，收尾中等它结束，空闲时开新一轮；wake=false（用户停止了本轮）只追加记录。 */
async function deliverTaskNotice(id: string, notice: TaskNotice, wake: boolean): Promise<void> {
  const entry = await ensureLive(id);
  if (!wake) {
    // 运行中 Pi 把它留到本轮结束再追加，不插进工具调用与结果之间。
    await entry.session.sendCustomMessage(noticeMessage(notice), { triggerTurn: false });
    return;
  }
  const run = entry.run;
  if (run && !run.finishing && !run.cancelled && entry.session.isStreaming) {
    run.notices.push(notice);
    sessionLog.debug('task.notice_steered', {
      sessionId: id,
      turnId: run.id,
      data: { taskId: notice.details.taskId, status: notice.details.status },
    });
    await entry.session.sendCustomMessage(noticeMessage(notice));
    return;
  }
  if (run || entry.session.isCompacting) {
    await (run ? run.done : entry.session.waitForIdle());
    return deliverTaskNotice(id, notice, wake);
  }
  const turnId = randomUUID();
  sessionLog.info('task.notice_wake', {
    sessionId: id,
    turnId,
    data: { taskId: notice.details.taskId, status: notice.details.status },
  });
  const message = noticeMessage({ ...notice, details: { ...notice.details, turnId } });
  await runTurn(id, entry, turnId, [], () =>
    entry.session.sendCustomMessage(message, { triggerTurn: true }),
  );
}

function takeSteers(entry: Live, run: Run) {
  return entry.session.clearQueue().steering.flatMap((prompt) => {
    const index = run.steers.findIndex((steer) => steer.prompt === prompt);
    return index < 0 ? [] : run.steers.splice(index, 1).map(({ input }) => input);
  });
}

function queuedDraft(inputs: ChatAskInput[]): ChatQueuedDraft | null {
  if (!inputs.length) return null;
  const messages = inputs.map((input) =>
    input.images ? { text: input.text, images: input.images } : readLegacyChatImages(input.text),
  );
  const images = messages.flatMap((item) => item.images);
  const sources = inputs.flatMap(promptSources);
  const sessions = inputs.flatMap((input) => input.sessions ?? []);
  const capabilities = inputs.flatMap((input) => input.capabilities ?? []);
  return {
    ...(images.length ? { images } : {}),
    ...(sources.length ? { sources } : {}),
    ...(sessions.length ? { sessions } : {}),
    ...(capabilities.length ? { capabilities } : {}),
    text: messages
      .map(({ text }) => text)
      .filter((text) => text.trim())
      .join('\n\n'),
    comments: inputs.flatMap(({ comments }) => comments),
    attachments: inputs.flatMap(({ attachments }) => attachments.map(chatAttachmentView)),
  };
}

export async function askSession(
  id: string,
  input: ChatAskInput,
  onFinish?: (status: TurnStatus) => void,
): Promise<WorkspaceChat> {
  const meta = row(id);
  if (meta.parent_id && !meta.sidechat_start) throw new Error('子 Agent 的会话只读');
  const entry = await ensureLive(id);
  const current = entry.run;
  if (current && !input.replaceLastUser) {
    if (!current.finishing && !current.cancelled) return steerRun(id, entry, current, input);
    // 实例可能在轮末按新配置重建，等完从头再来。
    await current.done;
    return askSession(id, input, onFinish);
  }
  if (entry.run) throw new Error('请等待当前回答完成');
  if (entry.session.isCompacting) throw new Error('正在压缩上下文，请稍候');
  const lastUser = input.replaceLastUser
    ? visibleBranch(entry.session.sessionManager.getBranch(), meta.sidechat_start).findLast(
        (item) => item.type === 'message' && item.message.role === 'user',
      )
    : undefined;
  if (input.replaceLastUser && !lastUser) throw new Error('没有可编辑的消息');
  const previous =
    lastUser?.type === 'message' && lastUser.message.role === 'user'
      ? readUserMessage(
          lastUser.message,
          messageMetadata(entry.session.sessionManager.getBranch()).get(lastUser.id),
        ).meta
      : undefined;
  const { prompt, userText, images, attachments, comments, turnId } = composePrompt(
    { ...input, materials: previous?.materials ?? input.materials },
    meta.project_id,
    entry.cwd,
    undefined,
    previous?.attachments,
  );
  const firstMessage =
    !input.replaceLastUser &&
    (meta.sidechat_start ? meta.message_count === 0 : entry.session.messages.length === 0);
  const result = await runTurn(
    id,
    entry,
    turnId,
    input.attachments,
    (run) => {
      if (
        firstMessage &&
        !onFinish &&
        row(id).title === (meta.sidechat_start ? '新旁问' : '新对话')
      ) {
        const label =
          userText ||
          comments[0]?.comment ||
          comments[0]?.quote ||
          attachments[0]?.name ||
          '图片请求';
        const fallback = storeTitle(id, label.replace(/\s+/g, ' '));
        if (userText && !meta.sidechat_start) run.pendingTitle = { text: userText, fallback };
      }
      return entry.session.prompt(prompt, images.length ? { images } : undefined);
    },
    { replaceLastUser: input.replaceLastUser, notify: !onFinish },
  );
  onFinish?.(result);
  return snapshot(id);
}

type TurnStatus = 'completed' | 'failed' | 'stopped';

/** 一轮执行的记账（登记 run、快照、冻结改动、推送状态、轮末释放附件）；不经这里开的一轮界面不显示运行中。
 * 子 Agent 的改动落在父会话这一轮的快照里，自己不拍快照、不弹提醒。 */
async function runTurn(
  id: string,
  entry: Live,
  turnId: string,
  attachments: string[],
  start: (run: Run) => Promise<void>,
  options: { replaceLastUser?: boolean; notify?: boolean } = {},
): Promise<TurnStatus> {
  const meta = row(id);
  const child = meta.parent_id !== null;
  let finishRun!: () => void;
  const run: Run = {
    reply: createReplyStream(entry.session, () => liveMessages(entry.session, meta.sidechat_start)),
    id: turnId,
    cancelled: false,
    steers: [],
    notices: [],
    done: new Promise<void>((resolve) => {
      finishRun = resolve;
    }),
  };
  entry.run = run;
  lastStreamFingerprints.delete(id);
  runEvent(id, 'running');
  let status: TurnStatus = 'completed';
  let stopReason: string | undefined;
  let errorMessage: string | undefined;
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  let before: changes.DirectorySnapshot | null = null;
  let captureError: string | undefined;
  let turnError: unknown;
  turnLog.info('turn.start', {
    sessionId: id,
    turnId,
    data: {
      kind: child ? 'subagent' : meta.sidechat_start ? 'sidechat' : 'main',
      model: entry.session.model?.id,
      provider: entry.providerId,
      attachments: attachments.length,
      replaceLastUser: Boolean(options.replaceLastUser),
    },
  });
  try {
    const refreshStartedAt = Date.now();
    await entry.refreshContext();
    turnLog.debug('context.refreshed', {
      sessionId: id,
      turnId,
      durationMs: Date.now() - refreshStartedAt,
    });
    if (isRemoteSession(meta)) captureError = '远程会话暂不记录目录快照';
    // 模型思考期间不会动文件：快照与请求并行，用户消息不必等它，工具执行前才等（见 beforeTool）。
    else if (!child)
      run.captured = changes.captureDirectory(entry.cwd).then(
        (snapshot) => {
          before = snapshot;
        },
        (error: unknown) => {
          captureError = error instanceof Error ? error.message : String(error);
          turnLog.warn('changes.capture_failed', { sessionId: id, turnId, error });
        },
      );
    // 只看本轮新产生的回复：扩展命令可能一条消息都不发，不能拿上一轮的结果来判本轮成败。
    if (options.replaceLastUser) await rewindLastUser(entry.session);
    const priorCount = entry.session.messages.length;
    if (run.cancelled) status = 'stopped';
    else await start(run);
    const last = entry.session.messages.slice(priorCount).findLast((m) => m.role === 'assistant');
    if (last?.role === 'assistant') {
      stopReason = last.stopReason;
      errorMessage = last.errorMessage;
    }
    if (run.cancelled || (last?.role === 'assistant' && last.stopReason === 'aborted'))
      status = 'stopped';
    else if (last?.role === 'assistant' && last.stopReason === 'error') status = 'failed';
  } catch (error) {
    status = 'failed';
    turnError = error;
    throw error;
  } finally {
    run.finishing = true;
    let changesError: string | undefined;
    try {
      await run.captured;
      if (!child)
        await changes.freezeTurnChanges(
          id,
          turnId,
          entry.cwd,
          startedAt,
          status,
          before,
          captureError,
        );
    } catch (error) {
      changesError = error instanceof Error ? error.message : String(error);
      turnLog.warn('changes.freeze_failed', { sessionId: id, turnId, error });
    }
    // Pi 最后一次取队列之后才插进来的消息没人送达，收尾后作为新一轮发出。
    const orphaned = takeSteers(entry, run);
    // 没送达的任务通知同样补投；用户停止了这一轮时只追加，不立刻再开一轮。
    const lostNotices = undeliveredNotices(entry, run);
    try {
      releaseChatAttachments([
        ...attachments,
        ...run.steers.flatMap((steer) => steer.input.attachments),
      ]);
      entry.run = undefined;
      if (entry.session.sessionFile) storeSessionFile(id, entry.session.sessionFile);
      touch(id, entry);
      runEvent(id, status, undefined, turnId, changesError);
      publish(id);
      if (options.notify !== false && status !== 'stopped' && !child)
        hostPorts().notifier.notifyRunFinished(id, status);
      if (entry.stale) disposeLive(id, entry);
    } finally {
      finishRun();
    }
    turnLog[status === 'failed' ? 'error' : 'info']('turn.end', {
      sessionId: id,
      turnId,
      durationMs: Date.now() - startedAtMs,
      ...(turnError !== undefined ? { error: turnError } : {}),
      data: {
        status,
        stopReason,
        errorMessage,
        steerCount: run.steers.length,
        orphanedSteers: orphaned.length,
        lostNotices: lostNotices.length,
        ...(changesError ? { changesError } : {}),
      },
    });
    for (const steer of orphaned)
      void askSession(id, steer).catch((error: unknown) =>
        turnLog.error('steer.resend_failed', { sessionId: id, turnId, error }),
      );
    for (const notice of lostNotices)
      void deliverTaskNotice(id, notice, !run.cancelled).catch((error: unknown) =>
        turnLog.error('task.notice_failed', { sessionId: id, turnId, error }),
      );
  }
  return status;
}

async function steerRun(id: string, entry: Live, run: Run, input: ChatAskInput) {
  const { prompt, images } = composePrompt(input, row(id).project_id, entry.cwd, run.id);
  await entry.session.steer(prompt, images.length ? images : undefined);
  run.steers.push({ prompt, input });
  turnLog.debug('steer.queued', { sessionId: id, turnId: run.id });
  return snapshot(id);
}
