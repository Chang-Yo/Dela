import { createContext } from 'react';
import type {
  AgentToolResult,
  BackgroundBashDetails,
  SubagentDetails,
  TaskNoticeDetails,
  WorkspaceChat,
} from '../../../core/protocol/agent';
import type { ToolStepStatus } from '../../../ui/agent/tool-step';
import { formatDuration } from './format-duration';

// 子 Agent 与后台命令在轨迹里只报状态与用时。后台任务的工具结果在派出时就定格了：
// 运行中看会话的后台任务列表，结束后看它的完成通知。

type TaskOutcome = {
  status: TaskNoticeDetails['status'];
  durationMs?: number;
  exitCode?: number;
  body?: string;
};

export type BackgroundTaskState = {
  running: Map<string, number>;
  finished: Map<string, TaskOutcome>;
};

export const BackgroundTaskContext = createContext<BackgroundTaskState>({
  running: new Map(),
  finished: new Map(),
});

export function backgroundTaskState(chat: WorkspaceChat): BackgroundTaskState {
  const finished = new Map<string, TaskOutcome>();
  // 同一个子会话可以多次启动。每次派发和追加都对应它之后的第一条完成通知。
  const outcomes = new Map<string, TaskOutcome>();
  for (let i = chat.messages.length - 1; i >= 0; i--) {
    const { task, content, toolResults } = chat.messages[i]!;
    if (task)
      outcomes.set(task.taskId, {
        status: task.status,
        durationMs: task.durationMs,
        exitCode: task.exitCode,
        body: content,
      });
    for (const result of toolResults ?? []) {
      const details = result.output?.details as SubagentDetails | BackgroundBashDetails | undefined;
      const outcome = details?.background && outcomes.get(details.taskId);
      if (outcome) finished.set(result.id, outcome);
    }
  }
  return {
    running: new Map((chat.tasks ?? []).map((task) => [task.id, task.startedAt])),
    finished,
  };
}

export type TaskRun =
  | { kind: 'running'; since?: number; background: boolean }
  | ({ kind: 'ended' } & TaskOutcome)
  /** 后台任务已不在列表里，完成通知却没送到：应用在它跑完前退出了。 */
  | { kind: 'unknown' }
  | { kind: 'interrupted' };

export const TASK_STEP_STATUS: Record<TaskNoticeDetails['status'], ToolStepStatus> = {
  completed: 'done',
  failed: 'error',
  stopped: 'interrupted',
};

export const TASK_STATUS_LABEL: Record<TaskNoticeDetails['status'], string> = {
  completed: '已完成',
  failed: '失败',
  stopped: '已停止',
};

function backgroundRun(result: AgentToolResult, tasks: BackgroundTaskState): TaskRun | undefined {
  const details = result.output?.details as SubagentDetails | BackgroundBashDetails | undefined;
  if (!details?.background) return undefined;
  const outcome = tasks.finished.get(result.id);
  if (outcome) return { kind: 'ended', ...outcome };
  const since = tasks.running.get(details.taskId);
  return since !== undefined ? { kind: 'running', since, background: true } : { kind: 'unknown' };
}

function subagentRun(result: AgentToolResult, live: boolean): TaskRun {
  if (result.finishedAt === undefined)
    return live
      ? { kind: 'running', since: result.startedAt, background: false }
      : { kind: 'interrupted' };
  const details = result.output?.details as SubagentDetails | undefined;
  const status =
    details && details.status !== 'running'
      ? details.status
      : result.output?.isError
        ? 'failed'
        : 'completed';
  // 工具输出开头的 taskId 是给模型续接用的，界面不显示。
  const reason = (result.output?.text ?? '').replace(/^taskId: \S+\n\n/, '').trim();
  return {
    kind: 'ended',
    status,
    durationMs: result.startedAt === undefined ? undefined : result.finishedAt - result.startedAt,
    body: (status === 'completed' ? details?.reply : reason) || undefined,
  };
}

export const isSubagentCall = (name: string) => name === 'task' || name === 'task_append';

export function taskRun(
  result: AgentToolResult,
  live: boolean,
  tasks: BackgroundTaskState,
): TaskRun | undefined {
  return (
    backgroundRun(result, tasks) ??
    (isSubagentCall(result.name) ? subagentRun(result, live) : undefined)
  );
}

export function taskStepStatus(run: TaskRun): ToolStepStatus {
  if (run.kind === 'running') return 'running';
  return run.kind === 'ended' ? TASK_STEP_STATUS[run.status] : 'interrupted';
}

export function taskMeta(run: TaskRun, now: number): string | undefined {
  switch (run.kind) {
    case 'running':
      return (
        [run.background && '后台', run.since !== undefined && formatDuration(now - run.since)]
          .filter(Boolean)
          .join(' · ') || undefined
      );
    case 'ended':
      if (run.status === 'failed')
        return run.exitCode === undefined ? TASK_STATUS_LABEL.failed : `退出码 ${run.exitCode}`;
      if (run.status === 'stopped') return TASK_STATUS_LABEL.stopped;
      return run.durationMs === undefined ? undefined : formatDuration(run.durationMs);
    case 'unknown':
      return '后台 · 已结束';
    case 'interrupted':
      return '未完成';
  }
}
