import { use, useState, type ReactNode } from 'react';
import type { AgentToolResult, WorkspaceChat } from '../../../core/protocol/agent';
import { DiffStat } from '../../../ui/agent/diff-stat';
import { ToolGroup } from '../../../ui/agent/tool-group';
import { ToolStep, type ToolStepStatus } from '../../../ui/agent/tool-step';
import { Trace } from '../../../ui/agent/trace';
import { useNow } from '../../../ui/hooks/use-now';
import { Shimmer } from '../../../ui/shimmer';
import { ChatMarkdown } from './markdown';
import { ReferenceIcon } from './ReferenceIcon';
import { BackgroundTaskContext, taskRun, taskStepStatus, type TaskRun } from './task-run';
import { TaskStep } from './task-step';
import { editStat } from './tool-output';
import { toolEntry, toolStepContent } from './tool-views';

type ChatParts = NonNullable<WorkspaceChat['messages'][number]['parts']>;
type Step = { result: AgentToolResult; run?: TaskRun; status: ToolStepStatus };
const thinkingLabel = 'Thinking';

function formatThinkingDuration(ms: number): string | null {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  if (seconds < 1) return null;
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function ThinkingRow({ since }: { since?: number }) {
  const [mountedAt] = useState(Date.now);
  const now = useNow(1000);
  const duration = formatThinkingDuration(now - (since ?? mountedAt));
  return (
    <div className="flex h-7 items-center gap-1.5 text-sm text-ink-3" role="status">
      <Shimmer>{duration ? `${thinkingLabel} for` : thinkingLabel}</Shimmer>
      {duration && <span className="tabular-nums text-ink-2">{duration}</span>}
    </div>
  );
}

function ChatToolStep({ result, run, status }: Step) {
  if (run) return <TaskStep result={result} run={run} />;
  const entry = toolEntry(result.name);
  const target = entry.target(result);
  const { meta, variant, body } = toolStepContent(entry, result, status);
  // 失败也走工具视图，只由行尾标记与卡片色条提示，不把正文染红。
  return (
    <ToolStep
      icon={entry.icon}
      label={status === 'running' ? entry.doing : entry.done}
      meta={meta}
      status={status}
      target={{
        text: target.text,
        title: target.title,
        mono: entry.mono,
        icon: target.key === 'path' && target.title && result.name !== 'ls' && (
          <ReferenceIcon
            title={target.title}
            kind="file"
            className="me-1 inline size-3.5 align-text-bottom"
          />
        ),
      }}
      variant={variant}
    >
      {body}
    </ToolStep>
  );
}

function summarize(results: AgentToolResult[]) {
  const kinds = new Map<string, AgentToolResult[]>();
  for (const result of results) {
    const group = kinds.get(result.name);
    if (group) group.push(result);
    else kinds.set(result.name, [result]);
  }
  return [...kinds]
    .map(([name, calls]) => {
      const entry = toolEntry(name);
      const target = entry.target(calls[0]!);
      const files = target.key === 'path' && name !== 'ls';
      const count = files
        ? new Set(calls.map((call) => entry.target(call).title || call.id)).size
        : calls.length;
      if (count === 1 && (kinds.size === 1 || name === 'edit'))
        return [entry.done, target.text].filter(Boolean).join(' ');
      return `${entry.done} ${count} ${entry.noun}`;
    })
    .join('，');
}

function editTotals(results: AgentToolResult[]) {
  const paths = new Set<string>();
  const total = { added: 0, deleted: 0 };
  for (const result of results) {
    if (result.name !== 'edit' || result.output?.isError) continue;
    const path = toolEntry(result.name).target(result).title;
    const stat = editStat(result);
    // 同一文件多次改写不能相加，整轮净改动由末尾的文件快照提供。
    if (!stat || !path || paths.has(path)) return null;
    paths.add(path);
    total.added += stat.added;
    total.deleted += stat.deleted;
  }
  return paths.size ? total : null;
}

function ChatToolGroup({
  results,
  live,
  thinking,
}: {
  results: AgentToolResult[];
  live: boolean;
  thinking: boolean;
}) {
  const tasks = use(BackgroundTaskContext);
  const steps = results.map((result): Step => {
    const run = taskRun(result, live, tasks);
    if (run) return { result, run, status: taskStepStatus(run) };
    const status = result.output?.isError
      ? 'error'
      : result.finishedAt !== undefined
        ? 'done'
        : live
          ? 'running'
          : 'interrupted';
    return { result, status };
  });
  const current =
    steps.findLast(
      ({ status, result }) => status === 'running' && result.startedAt !== undefined,
    ) ?? steps.findLast(({ status }) => status === 'running');
  // 思考时标题不再包含工具名，展开后即使只有一个动作也要保留它的记录。
  const single = !thinking && steps.length === 1 ? steps[0] : undefined;
  if (single?.run) return <TaskStep result={single.result} run={single.run} tone="neutral" />;
  const entry = toolEntry(current?.result.name ?? results[0]!.name);
  const detail = single && toolStepContent(entry, single.result, single.status);
  let summary: string;
  let meta: ReactNode;
  if (thinking) {
    summary = thinkingLabel;
  } else if (current) {
    summary = [entry.doing, entry.target(current.result).text].filter(Boolean).join(' ');
  } else {
    const failed = steps.filter(({ status }) => status === 'error').length;
    const interrupted = steps.some(({ status }) => status === 'interrupted');
    const counts = editTotals(results);
    const completed = !failed && !interrupted && results[0]?.name !== 'task';
    summary = (completed ? '已' : '') + summarize(results);
    meta = failed ? (
      `${failed} 项失败`
    ) : interrupted ? (
      '未完成'
    ) : counts ? (
      <DiffStat counts={counts} hideZero neutral />
    ) : (
      detail?.meta
    );
  }
  const lastFinishedAt = results.reduce(
    (latest, result) =>
      result.finishedAt !== undefined && result.finishedAt > latest ? result.finishedAt : latest,
    0,
  );
  return (
    <ToolGroup
      expandedSummary={thinking ? summarize(results) : undefined}
      icon={entry.icon}
      running={thinking || Boolean(current)}
      meta={meta}
      summary={summary}
    >
      {single ? (
        detail?.body
      ) : (
        <>
          {steps.map((step) => (
            <ChatToolStep key={step.result.id} {...step} />
          ))}
          {thinking && <ThinkingRow since={lastFinishedAt || undefined} />}
        </>
      )}
    </ToolGroup>
  );
}

export function ReplyTrace({
  parts,
  live,
  thinking,
  renderText,
}: {
  parts: ChatParts;
  live: boolean;
  thinking: boolean;
  renderText?: (text: string) => ReactNode;
}) {
  const blocks: { key: number; part: Exclude<ChatParts[number], { type: 'reasoning' }> }[] = [];
  parts.forEach((part, index) => {
    if (part.type === 'reasoning') return;
    if (part.type === 'text') {
      if (part.text.trim()) blocks.push({ key: index, part });
      return;
    }
    if (!part.results.length) return;
    const last = blocks.at(-1);
    if (last?.part.type === 'tools') last.part.results.push(...part.results);
    else blocks.push({ key: index, part: { type: 'tools', results: [...part.results] } });
  });
  const tail = blocks.at(-1)?.part;
  return (
    <Trace>
      {blocks.map(({ key, part }) =>
        part.type === 'tools' ? (
          <ChatToolGroup
            key={key}
            live={live}
            thinking={thinking && part === tail}
            results={part.results}
          />
        ) : (
          <div
            key={key}
            data-assistant-body
            className="my-3 min-w-0 font-content text-sm leading-7 text-ink first:mt-0"
          >
            {renderText ? (
              renderText(part.text)
            ) : (
              <ChatMarkdown animated={false}>{part.text}</ChatMarkdown>
            )}
          </div>
        ),
      )}
      {thinking && tail?.type !== 'tools' && (
        <p className="h-7 text-sm leading-7" role="status">
          <Shimmer>{thinkingLabel}</Shimmer>
        </p>
      )}
    </Trace>
  );
}
