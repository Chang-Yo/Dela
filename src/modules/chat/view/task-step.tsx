import { Bot, SquareTerminal } from 'lucide-react';
import type {
  AgentToolResult,
  SubagentDetails,
  TaskNoticeDetails,
} from '../../../core/protocol/agent';
import { SubagentCard } from '../../../ui/agent/subagent-card';
import { ToolStep, type ToolStepProps } from '../../../ui/agent/tool-step';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { useNow } from '../../../ui/hooks/use-now';
import { useChatTabSource } from './chat-source';
import { formatDuration } from './format-duration';
import { ChatMarkdown } from './markdown';
import {
  TASK_STATUS_LABEL,
  TASK_STEP_STATUS,
  isSubagentCall,
  taskMeta,
  taskStepStatus,
  type TaskRun,
} from './task-run';
import { BashView, openSubagent, toolEntry } from './tool-views';

export function TaskStep({
  result,
  run,
  tone,
}: {
  result: AgentToolResult;
  run: TaskRun;
  tone?: ToolStepProps['tone'];
}) {
  const { navigate } = useChatTabSource();
  const now = useNow(1000, run.kind === 'running');
  const status = taskStepStatus(run);
  const entry = toolEntry(result.name);
  const target = entry.target(result);
  const subagent = isSubagentCall(result.name);
  const details = result.output?.details as SubagentDetails | undefined;
  const input = (result.input ?? {}) as { prompt?: unknown; command?: unknown; content?: unknown };
  const instruction = result.name === 'task_append' ? input.content : input.prompt;
  const prompt = typeof instruction === 'string' ? instruction : '';
  const command = typeof input.command === 'string' ? input.command : '';
  const reply = run.kind === 'ended' ? run.body : undefined;
  return (
    <ToolStep
      action={
        subagent &&
        details && (
          <Tooltip content="打开子会话">
            <Button
              className="shrink-0"
              onClick={() => void openSubagent(details.taskId, navigate)}
              size="sm"
              variant="ghost"
            >
              打开
            </Button>
          </Tooltip>
        )
      }
      icon={entry.icon}
      label={status === 'running' ? entry.doing : entry.done}
      meta={taskMeta(run, now)}
      status={status}
      tone={tone}
      target={{ text: target.text, title: target.title, mono: entry.mono }}
    >
      {subagent
        ? (prompt || reply) && (
            <SubagentCard
              prompt={prompt}
              result={reply && <ChatMarkdown animated={false}>{reply}</ChatMarkdown>}
            />
          )
        : command && (
            <BashView command={command} failed={status === 'error'} output={reply ?? ''} />
          )}
    </ToolStep>
  );
}

export function TaskNoticeStep({ content, task }: { content: string; task: TaskNoticeDetails }) {
  return (
    <ToolStep
      className="my-2"
      icon={task.kind === 'bash' ? <SquareTerminal /> : <Bot />}
      label={`后台${task.kind === 'bash' ? '命令' : '子 Agent '}${TASK_STATUS_LABEL[task.status]}`}
      meta={
        task.status === 'failed' && task.exitCode !== undefined
          ? `退出码 ${task.exitCode}`
          : formatDuration(task.durationMs)
      }
      status={TASK_STEP_STATUS[task.status]}
      target={{ text: task.label, title: task.label, mono: task.kind === 'bash' }}
    >
      {content.trim() && (
        <ChatMarkdown className="text-sm" mode="static">
          {content}
        </ChatMarkdown>
      )}
    </ToolStep>
  );
}
