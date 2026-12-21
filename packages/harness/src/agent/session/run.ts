import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { open } from 'node:fs/promises';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { AgentSession, AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import {
  agentContract,
  type ChatAskInput,
  type ChatQueuedDraft,
  type RunStatus,
  type TaskNoticeDetails,
  type WorkspaceChat,
} from '@dela-agent/platform/protocol/agent';
import { emit, hostPorts } from '@dela-agent/platform/ports';
import { remoteBackend } from '@dela-agent/platform/remote/operations';
import * as changes from '../changes';
import { agentEnvironment } from '../environment';
import { readLegacyChatImages } from '@dela-agent/platform/protocol/chat-input';
import { chatAttachmentView, releaseChatAttachments } from '../media';
import { openPiSession, rewindLastUser } from '../pi';
import titlePrompt from '../prompts/title.md?raw';
import { taskTool, type SubagentResult } from '../subagent';
import {
  backgroundTools,
  runningTasks,
  stopAllTasks,
  type TaskNotice,
  type TaskParent,
} from '../tasks';
import { live, type Live, type Run } from './live';
import {
  encodeMeta,
  createReplyStream,
  publish,
  queuedTexts,
  snapshot,
  TASK_NOTICE,
} from './projection';
import { composePrompt } from './prompt';
import { messageMetadata, readUserMessage } from './message-meta';
import {
  countBranchUserMessages,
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

const opening = new Map<string, Promise<Live>>();

export function ensureLive(id: string): Promise<Live> {
  const existing = live.get(id);
  if (existing) return Promise.resolve(existing);
  let pending = opening.get(id);
  if (!pending) {
    pending = openLive(id).finally(() => opening.delete(id));
    opening.set(id, pending);
  }
  return pending;
}

async function openLive(id: string): Promise<Live> {
  const meta = row(id);
  const choice = readySelection(meta);
  const { selection } = choice;
  // 沿用来的选择在会话开始使用时写下，之后别的会话换模型不再影响它。
  if (!choice.stored) storeModel(id, selection.provider.id, selection.model, selection.effort);
  const cwd = sessionCwd(meta.project_id, meta.cwd);
  const options = await agentEnvironment(
    (): number => harness.toolOutputLimits.maxTokens,
  ).sessionOptions(meta.project_id, cwd, id);
  const delegates = !meta.parent_id;
  const remote = meta.project_id ? hostPorts().projects.remoteOf(meta.project_id) : null;
  const parent: TaskParent = {
    id,
    publish: () => publish(id),
    deliver: (notice) => deliverTaskNotice(id, notice, true),
  };
  const { session, refreshContext, harness } = await openPiSession({
    cwd,
    file: existsSync(meta.file) ? meta.file : undefined,
    selection,
    ...options,
    getActiveTasks: () => runningTasks(id),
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
            taskTool(parent, cwd, runSubagent),
          ],
        }
      : {}),
    ...(meta.parent_id ? { parentSession: row(meta.parent_id).file } : {}),
    beforeTool: () => live.get(id)?.run?.captured,
  });
  if (session.sessionFile && session.sessionFile !== meta.file)
    storeSessionFile(id, session.sessionFile);
  const entry: Live = {
    session,
    harness,
    refreshContext,
    cwd,
    providerId: selection.provider.id,
    unsubscribe: () => {},
  };
  entry.unsubscribe = session.subscribe((event) => onEvent(id, entry, event));
  live.set(id, entry);
  return entry;
}

export function disposeLive(id: string, entry: Live): void {
  entry.harness.dispose();
  entry.unsubscribe();
  live.delete(id);
  entry.session.dispose();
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

export function invalidateEmptySessions() {
  for (const [id, entry] of live)
    if (!entry.run && entry.session.isIdle && entry.session.messages.length === 0)
      disposeLive(id, entry);
}

/** 模型或能力配置改变：空闲实例立即丢弃，运行中的轮末丢弃，下次使用时按新配置重建。
 *  给了 providerId 就只处理用这个提供商的会话。 */
export function invalidateSessions(providerId?: string) {
  for (const [id, entry] of live) {
    if (providerId && entry.providerId !== providerId) continue;
    // 压缩也算忙：此时丢弃会话会中止压缩（dispose 里的 abortCompaction）。
    if (!entry.run && !entry.session.isCompacting) disposeLive(id, entry);
    else {
      entry.stale = true;
    }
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
    { maxTokens: 256, maxRetries: 0, signal: AbortSignal.timeout(30_000) },
  );
  if (reply.stopReason !== 'stop') return;
  const json = reply.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('');
  const { title } = generatedTitle.parse(JSON.parse(json));
  const changed = storeGeneratedTitle(id, fallback, title.replace(/\s+/g, ' '));
  if (changed) emit(agentContract, 'session-title-changed', changed);
}

function onEvent(id: string, entry: Live, event: AgentSessionEvent) {
  const reply = entry.run?.reply;
  switch (event.type) {
    case 'message_start':
      // 主请求收到响应后才生成标题，避免标题抢先占用模型额度。失败时保留首句。
      if (event.message.role === 'assistant' && entry.run?.pendingTitle) {
        const { text, fallback } = entry.run.pendingTitle;
        entry.run.pendingTitle = undefined;
        if (event.message.stopReason !== 'error' && event.message.stopReason !== 'aborted')
          void generateSessionTitle(id, entry.session, text, fallback).catch(() => {});
      }
      break;
    case 'tool_execution_start':
    case 'tool_execution_end':
      reply?.trackTool(event);
      runEvent(id, 'running', reply?.activeTool);
      publish(id);
      break;
    case 'tool_execution_update':
      reply?.trackTool(event);
      if (event.toolName === 'task') publish(id);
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
      queueMicrotask(() => {
        touch(id, entry);
        publish(id);
      });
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

function stream(id: string, entry: Live) {
  const message = entry.run?.reply.update();
  if (message)
    emit(agentContract, 'session-stream', {
      sessionId: id,
      message,
      activeTool: entry.run?.reply.activeTool,
    });
}

function touch(id: string, entry: Live) {
  storeActivity(id, countBranchUserMessages(entry.session.sessionManager.getBranch()));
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
  const stop = () => cancelRun(id);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const { status, last } = await runTurn(id, entry, turnId, [], () =>
      entry.session.prompt(`${encodeMeta({ turnId, body: prompt })}${prompt}`),
    );
    if (!last) return { status, reply: null };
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
  const queued = entry?.run ? queuedDraft(takeSteers(entry, entry.run)) : null;
  if (entry?.run) entry.run.cancelled = true;
  void entry?.session.abort();
  return queued;
}

export function withdrawQueued(id: string): ChatQueuedDraft | null {
  const entry = live.get(id);
  if (!entry?.run) return null;
  const draft = queuedDraft(takeSteers(entry, entry.run));
  for (const notice of undeliveredNotices(entry, entry.run))
    void entry.session.sendCustomMessage(noticeMessage(notice));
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
    await entry.session.sendCustomMessage(noticeMessage(notice));
    return;
  }
  if (run || entry.session.isCompacting) {
    await (run ? run.done : entry.session.waitForIdle());
    return deliverTaskNotice(id, notice, wake);
  }
  const turnId = randomUUID();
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
  return {
    ...(images.length ? { images } : {}),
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
  if (row(id).parent_id) throw new Error('子 Agent 的会话只读');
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
    ? entry.session.sessionManager
        .getBranch()
        .findLast((item) => item.type === 'message' && item.message.role === 'user')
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
    row(id).project_id,
    entry.cwd,
    undefined,
    previous?.attachments,
  );
  const firstMessage = !input.replaceLastUser && entry.session.messages.length === 0;
  const { status } = await runTurn(
    id,
    entry,
    turnId,
    input.attachments,
    (run) => {
      if (firstMessage && !onFinish && row(id).title === '新对话') {
        const label =
          userText ||
          comments[0]?.comment ||
          comments[0]?.quote ||
          attachments[0]?.name ||
          '图片请求';
        const fallback = storeTitle(id, label.replace(/\s+/g, ' '));
        if (userText) run.pendingTitle = { text: userText, fallback };
      }
      return entry.session.prompt(prompt, images.length ? { images } : undefined);
    },
    { replaceLastUser: input.replaceLastUser, notify: !onFinish },
  );
  onFinish?.(status);
  return snapshot(id);
}

type TurnStatus = 'completed' | 'failed' | 'stopped';

/** 子 Agent 的改动落在父会话这一轮的快照里，自己不拍快照、不弹提醒。 */
async function runTurn(
  id: string,
  entry: Live,
  turnId: string,
  attachments: string[],
  start: (run: Run) => Promise<void>,
  options: { replaceLastUser?: boolean; notify?: boolean } = {},
): Promise<{ status: TurnStatus; last?: AssistantMessage }> {
  const meta = row(id);
  const child = meta.parent_id !== null;
  let finishRun!: () => void;
  const run: Run = {
    reply: createReplyStream(entry.session),
    id: turnId,
    cancelled: false,
    steers: [],
    notices: [],
    done: new Promise<void>((resolve) => {
      finishRun = resolve;
    }),
  };
  entry.run = run;
  runEvent(id, 'running');
  let status: TurnStatus = 'completed';
  const startedAt = new Date().toISOString();
  let before: changes.DirectorySnapshot | null = null;
  let captureError: string | undefined;
  try {
    await entry.refreshContext();
    if (isRemoteSession(meta)) captureError = '远程会话暂不记录目录快照';
    // 模型思考期间不会动文件：快照与请求并行，用户消息不必等它，工具执行前才等（见 beforeTool）。
    else if (!child)
      run.captured = changes.captureDirectory(entry.cwd).then(
        (snapshot) => {
          before = snapshot;
        },
        (error: unknown) => {
          captureError = error instanceof Error ? error.message : String(error);
        },
      );
    if (options.replaceLastUser) await rewindLastUser(entry.session);
    else if (!run.cancelled) {
      const adopted = entry.harness.adoptReadyCompaction();
      if (adopted !== undefined) {
        entry.compactedTokens = adopted;
        touch(id, entry);
        publish(id);
      }
    }
    // 压缩会缩短模型上下文，分支条目的 ID 仍能区分本轮和旧回复。
    const { sessionManager } = entry.session;
    const priorBranchIds = new Set(sessionManager.getBranch().map((item) => item.id));
    if (!run.cancelled) await start(run);
    let last: AssistantMessage | undefined;
    for (const item of sessionManager.getBranch()) {
      if (
        item.type === 'message' &&
        item.message.role === 'assistant' &&
        !priorBranchIds.has(item.id)
      )
        last = item.message;
    }
    if (run.cancelled || last?.stopReason === 'aborted') status = 'stopped';
    else if (last?.stopReason === 'error') status = 'failed';
    // Pi 追加完 JSONL 后才会返回，但此时内容可能仍在系统缓存里。
    // 每轮只同步一次，避免掉电后数据库有完成回执，会话却没有这轮消息和工具记录。
    const file = entry.session.sessionFile;
    if (file && (status === 'completed' || existsSync(file))) {
      const log = await open(file, 'r+');
      try {
        await log.sync();
      } finally {
        await log.close();
      }
    }
    return { status, last };
  } catch (error) {
    status = 'failed';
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
      else if (!child && status === 'completed')
        entry.harness.maybeStartBackgroundCompaction({ activeTasks: runningTasks(id) });
    } finally {
      finishRun();
    }
    for (const steer of orphaned)
      void askSession(id, steer).catch((error: unknown) =>
        console.error('插队消息发送失败', error),
      );
    for (const notice of lostNotices)
      void deliverTaskNotice(id, notice, !run.cancelled).catch((error: unknown) =>
        console.error('后台任务通知投递失败', error),
      );
  }
}

async function steerRun(id: string, entry: Live, run: Run, input: ChatAskInput) {
  const { prompt, images } = composePrompt(input, row(id).project_id, entry.cwd, run.id);
  await entry.session.steer(prompt, images.length ? images : undefined);
  run.steers.push({ prompt, input });
  return snapshot(id);
}
