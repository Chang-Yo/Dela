/** 后台任务（后台 bash 与子 Agent）：结束时向父会话投递一条通知（只投一次）；
 * 归档、删除父会话与退出应用时全部结束，不投递，重启不恢复。 */
import {
  createWriteStream,
  mkdirSync,
  openSync,
  readSync,
  closeSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { finished } from 'node:stream/promises';
import { z } from 'zod';
import { readConfigFile, sectionOf } from '../config-files';
import type { BashOperations, ToolDefinition } from '@earendil-works/pi-coding-agent';
import type {
  BackgroundBashDetails,
  BackgroundTaskView,
  TaskNoticeDetails,
  TaskStatus,
} from '../protocol/agent';
import type { RemoteBackend } from '../remote/operations';
import { loadPi, localBashOperations } from './pi';
import { hostPorts } from '../ports';
import { createLogger } from '../observability';

const taskLog = createLogger('agent.task');

export interface TaskNotice {
  text: string;
  /** bodyStart：正文（回复或输出末尾）在 text 中的起点，界面只显示正文。 */
  details: TaskNoticeDetails & { bodyStart: number };
}

/** 任务所属的父会话：由会话运行层注入，任务层因此不依赖会话。 */
export interface TaskParent {
  id: string;
  publish(): void;
  deliver(notice: TaskNotice): Promise<void>;
}

export interface TaskOutcome {
  status: Exclude<TaskStatus, 'running'>;
  exitCode?: number | null;
  reply?: string | null;
  error?: string;
}

interface BackgroundTask {
  id: string;
  parent: TaskParent;
  kind: 'bash' | 'subagent';
  label: string;
  startedAt: number;
  finishedAt?: number;
  status: TaskStatus;
  outcome?: TaskOutcome;
  stoppedBy?: 'user' | 'model' | 'session';
  stop: () => void;
  settled: Promise<void>;
  pendingInstructions?: string[];
  log?: string;
  tail: string;
}

const tasks = new Map<string, BackgroundTask>();
const TAIL_CHARS = 4000;
const NOTICE_LINES = 20;
const OUTPUT_LIMIT = 50 * 1024;

let logDirectory: string | undefined;
function logDir() {
  if (!logDirectory) {
    logDirectory = join(hostPorts().paths.userData(), 'background-tasks');
    rmSync(logDirectory, { recursive: true, force: true });
    mkdirSync(logDirectory, { recursive: true });
  }
  return logDirectory;
}

export function trackTask(
  task: Omit<BackgroundTask, 'startedAt' | 'status' | 'tail' | 'settled'> & {
    tail?: string;
  },
  done: Promise<TaskOutcome>,
) {
  const entry: BackgroundTask = {
    ...task,
    tail: task.tail ?? '',
    startedAt: Date.now(),
    status: 'running',
    settled: done
      .catch((error: unknown): TaskOutcome => ({
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      }))
      .then((outcome) => {
        if (entry.stoppedBy && outcome.status !== 'completed')
          outcome = { ...outcome, status: 'stopped' };
        Object.assign(entry, {
          status: outcome.status,
          outcome,
          finishedAt: Date.now(),
        });
        taskLog[outcome.status === 'failed' ? 'warn' : 'info']('task.end', {
          sessionId: entry.parent.id,
          durationMs: entry.finishedAt! - entry.startedAt,
          data: {
            taskId: entry.id,
            kind: entry.kind,
            status: outcome.status,
            exitCode: outcome.exitCode,
            stoppedBy: entry.stoppedBy,
            error: outcome.error,
          },
        });
        // 父会话正在归档或删除：不投递，也不推快照（删除后会话已不存在）。
        if (entry.stoppedBy === 'session') return;
        entry.parent.publish();
        void entry.parent.deliver(notice(entry)).catch((error: unknown) =>
          taskLog.error('task.notice_failed', {
            sessionId: entry.parent.id,
            error,
            data: { taskId: entry.id },
          }),
        );
      }),
  };
  tasks.set(entry.id, entry);
  taskLog.info('task.start', {
    sessionId: entry.parent.id,
    data: { taskId: entry.id, kind: entry.kind },
  });
  entry.parent.publish();
}

export const taskRunning = (id: string) => tasks.get(id)?.status === 'running';

// 后台任务先返回编号，子会话可能还在加载。首条请求发出后由 Pi 接管追加指令。
export function appendBeforeStart(id: string, content: string) {
  const task = tasks.get(id);
  if (task?.status !== 'running' || task.stoppedBy || !task.pendingInstructions) return false;
  task.pendingInstructions.push(content);
  return true;
}

export function takeInitialPrompt(id: string, prompt: string) {
  const task = tasks.get(id);
  if (!task?.pendingInstructions) return prompt;
  const parts = [prompt, ...task.pendingInstructions];
  delete task.pendingInstructions;
  return parts.join('\n\n');
}

export function runningTasks(parentId: string): BackgroundTaskView[] {
  return [...tasks.values()]
    .filter((task) => task.parent.id === parentId && task.status === 'running')
    .map(({ id, kind, label, startedAt }) => ({ id, kind, label, startedAt }));
}

export function stopUserTask(parentId: string, id: string) {
  ownTask(parentId, id);
  stopTask(id, 'user');
}

export function stopTask(id: string, by: 'user' | 'model' | 'session') {
  const task = tasks.get(id);
  if (task?.status !== 'running') return;
  task.stoppedBy ??= by;
  taskLog.info('task.stop', {
    sessionId: task.parent.id,
    data: { taskId: task.id, kind: task.kind, by },
  });
  task.stop();
}

/** 归档、删除父会话时结束它的全部后台任务，不投递通知。 */
export function stopSessionTasks(parentId: string) {
  for (const task of tasks.values()) if (task.parent.id === parentId) stopTask(task.id, 'session');
}

/** 退出应用：结束全部任务并等它们落定，远端的取消要赶在隧道关掉之前送到。 */
export async function stopAllTasks() {
  const running = [...tasks.values()].filter((task) => task.status === 'running');
  for (const task of running) stopTask(task.id, 'session');
  await Promise.all(running.map((task) => task.settled));
}

const statusText = (outcome: TaskOutcome) =>
  outcome.status === 'completed'
    ? 'Completed'
    : outcome.status === 'stopped'
      ? 'Stopped'
      : outcome.exitCode != null
        ? `Failed with exit code ${outcome.exitCode}`
        : `Failed${outcome.error ? `: ${outcome.error}` : ''}`;

function notice(task: BackgroundTask): TaskNotice {
  const outcome = task.outcome!;
  const durationMs = task.finishedAt! - task.startedAt;
  const tail = task.tail.split('\n').slice(-NOTICE_LINES).join('\n').trimEnd();
  const body =
    task.kind === 'bash' ? (tail ? `\`\`\`\n${tail}\n\`\`\`` : '') : (outcome.reply ?? '');
  const header = [
    `Background task finished (taskId: ${task.id})`,
    task.kind === 'bash' ? `Command: ${task.label}` : `Subagent task: ${task.label}`,
    `Status: ${statusText(outcome)}`,
    ...(task.stoppedBy === 'user' ? ['The user stopped the task.'] : []),
    task.kind === 'bash'
      ? body
        ? 'Output tail:'
        : 'No output.'
      : body
        ? 'Final reply:'
        : 'No final reply.',
    '',
  ].join('\n');
  return {
    text: header + body,
    details: {
      bodyStart: header.length,
      taskId: task.id,
      kind: task.kind,
      label: task.label,
      status: outcome.status,
      ...(outcome.exitCode != null ? { exitCode: outcome.exitCode } : {}),
      durationMs,
      noticeId: randomUUID(),
    },
  };
}

export type BashRunner = (
  command: string,
  options: {
    signal: AbortSignal;
    timeout?: number;
    onData: (chunk: Buffer) => void;
  },
) => Promise<TaskOutcome>;

function localBash(
  cwd: string,
  bash: BashOperations,
  commandPrefix: string | undefined,
): BashRunner {
  return async (command, options) => {
    const script = commandPrefix ? `${commandPrefix}\n${command}` : command;
    try {
      const { exitCode } = await bash.exec(script, cwd, { ...options, env: process.env });
      return { status: exitCode === 0 ? 'completed' : 'failed', exitCode };
    } catch (error) {
      if (error instanceof Error && error.message === `timeout:${options.timeout}`) {
        return { status: 'failed', error: `Timed out after ${options.timeout} seconds.` };
      }
      throw error;
    }
  };
}

function startBash(
  parent: TaskParent,
  command: string,
  timeout: number | undefined,
  run: BashRunner,
): string {
  const id = randomUUID();
  const log = join(logDir(), `${id}.log`);
  const file = createWriteStream(log, { fd: openSync(log, 'w') });
  const abort = new AbortController();
  const onData = (chunk: Buffer) => {
    file.write(chunk);
    const task = tasks.get(id);
    if (task) task.tail = (task.tail + chunk.toString()).slice(-TAIL_CHARS);
  };
  trackTask(
    {
      id,
      parent,
      kind: 'bash',
      label: command,
      stop: () => abort.abort(),
      log,
    },
    run(command, { signal: abort.signal, timeout, onData }).finally(() =>
      finished(file.end(), { cleanup: true }),
    ),
  );
  return id;
}

function readLog(log: string, offset: number | undefined) {
  const size = statSync(log).size;
  const start = Math.min(offset ?? Math.max(0, size - OUTPUT_LIMIT), size);
  const length = Math.min(OUTPUT_LIMIT, size - start);
  const buffer = Buffer.alloc(length);
  const fd = openSync(log, 'r');
  try {
    readSync(fd, buffer, 0, length, start);
  } finally {
    closeSync(fd);
  }
  return { text: buffer.toString(), start, end: start + length, size };
}

function ownTask(parentId: string, id: string): BackgroundTask {
  const task = tasks.get(id);
  if (task?.parent.id !== parentId) throw new Error(`Background task not found: ${id}`);
  return task;
}

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
  details: undefined,
});

const schema = (value: z.ZodType) =>
  z.toJSONSchema(value, { io: 'input' }) as ToolDefinition['parameters'];
const statusSchema = z.enum(['running', 'completed', 'failed', 'stopped']);

export async function backgroundTools(
  parent: TaskParent,
  cwd: string,
  shellPath: string,
  commandPrefix: string | undefined,
  remote: RemoteBackend | null,
): Promise<ToolDefinition[]> {
  const pi = await loadPi();
  const exposure = sectionOf(readConfigFile('config.json'), 'toolExposure');
  const operations = remote?.bash ?? localBashOperations(pi, shellPath);
  const bash = pi.createBashToolDefinition(cwd, {
    operations,
    commandPrefix: remote ? undefined : commandPrefix,
  });
  const bashSchema = bash.parameters as unknown as {
    properties: Record<string, unknown>;
  };
  return [
    {
      ...bash,
      outputSchema: {
        anyOf: [
          bash.outputSchema,
          schema(z.object({ taskId: z.string(), background: z.literal(true) })),
        ],
      } as unknown as ToolDefinition['parameters'],
      parameters: {
        ...bashSchema,
        properties: {
          ...bashSchema.properties,
          background: {
            type: 'boolean',
            description:
              'Return a taskId immediately. Completion will be reported. Use task_output to inspect or task_stop to stop.',
          },
        },
      } as unknown as ToolDefinition['parameters'],
      async execute(
        toolCallId,
        params: { command: string; timeout?: number; background?: boolean },
        signal,
        onUpdate,
        ctx,
      ) {
        if (!params.background) return bash.execute(toolCallId, params, signal, onUpdate, ctx);
        // 本机缺少 Bash 时立即报错，避免先返回一个已启动的任务 ID。
        if (!remote) pi.getShellConfig(shellPath);
        const run: BashRunner = remote
          ? (command, options) => remote.runInBackground(command, cwd, options)
          : localBash(cwd, operations, commandPrefix);
        const id = startBash(parent, params.command, params.timeout, run);
        return {
          ...text(`Started background task (taskId: ${id}). Completion will be reported.`),
          structuredContent: { taskId: id, background: true },
          details: {
            taskId: id,
            background: true,
          } satisfies BackgroundBashDetails,
        };
      },
    } as ToolDefinition,
    {
      name: 'task_query',
      label: 'task_query',
      exposure: exposure.task_query === 'direct' ? 'direct' : 'deferred',
      description:
        'List background tasks in this session, optionally filtered by status, or look up one by taskId. Read results with task_output. Completion is reported automatically.',
      parameters: schema(
        z.strictObject({ taskId: z.string().min(1).optional(), status: statusSchema.optional() }),
      ),
      outputSchema: schema(
        z.array(
          z.object({
            taskId: z.string(),
            kind: z.enum(['bash', 'subagent']),
            label: z.string(),
            status: statusSchema,
            startedAt: z.number(),
            finishedAt: z.number().optional(),
          }),
        ),
      ),
      async execute(_id, params: { taskId?: string; status?: TaskStatus }) {
        const owned = params.taskId
          ? [ownTask(parent.id, params.taskId)]
          : [...tasks.values()].filter((task) => task.parent.id === parent.id);
        const results = owned
          .filter((task) => !params.status || task.status === params.status)
          .map(({ id, kind, label, status, startedAt, finishedAt }) => ({
            taskId: id,
            kind,
            label,
            status,
            startedAt,
            ...(finishedAt === undefined ? {} : { finishedAt }),
          }));
        return { ...text(JSON.stringify(results)), structuredContent: results };
      },
    },
    {
      name: 'task_output',
      label: 'task_output',
      exposure: exposure.task_output === 'direct' ? 'direct' : 'deferred',
      description:
        'Read a background task status and command output or subagent reply. Pass nextOffset as offset to read new command output.',
      parameters: schema(
        z.strictObject({
          taskId: z.string().min(1),
          offset: z.number().int().nonnegative().describe('Starting byte offset.').optional(),
        }),
      ),
      outputSchema: schema(
        z.object({
          status: statusSchema,
          output: z.string(),
          nextOffset: z.number().int().optional(),
          exitCode: z.number().int().optional(),
          error: z.string().optional(),
        }),
      ),
      async execute(_id, params: { taskId: string; offset?: number }) {
        const task = ownTask(parent.id, params.taskId);
        const status = task.outcome ? statusText(task.outcome) : 'Running';
        const log = task.log ? readLog(task.log, params.offset) : undefined;
        const output = log?.text ?? task.outcome?.reply ?? '';
        return {
          ...text(
            [
              `Status: ${status}`,
              ...(log
                ? [
                    `Output (bytes ${log.start}–${log.end} of ${log.size}):`,
                    output || '(No output.)',
                    `nextOffset: ${log.end}`,
                  ]
                : output
                  ? ['Final reply:', output]
                  : []),
            ].join('\n'),
          ),
          structuredContent: {
            status: task.status,
            output,
            ...(log && { nextOffset: log.end }),
            ...(task.outcome?.exitCode != null && { exitCode: task.outcome.exitCode }),
            ...(task.outcome?.error && { error: task.outcome.error }),
          },
        };
      },
    },
    {
      name: 'task_stop',
      label: 'task_stop',
      exposure: exposure.task_stop === 'direct' ? 'direct' : 'deferred',
      executionMode: 'sequential',
      description:
        'Terminate a background command and its child processes, or abort a subagent turn.',
      parameters: {
        type: 'object',
        properties: { taskId: { type: 'string' } },
        required: ['taskId'],
      } as unknown as ToolDefinition['parameters'],
      async execute(_id, params: { taskId: string }) {
        const task = ownTask(parent.id, params.taskId);
        if (task.status !== 'running')
          return text(`Already finished: ${statusText(task.outcome!)}`);
        stopTask(task.id, 'model');
        return text('Stopped.');
      },
    },
  ];
}
