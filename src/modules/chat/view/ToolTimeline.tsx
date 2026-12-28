import { use, type ReactNode } from 'react';
import type { AgentToolResult, WorkspaceChat } from '../../../core/protocol/agent';
import { DiffStat } from '../../../ui/agent/diff-stat';
import { ToolGroup } from '../../../ui/agent/tool-group';
import { ToolStep, type ToolStepStatus } from '../../../ui/agent/tool-step';
import { Trace } from '../../../ui/agent/trace';
import { ChatMarkdown } from './markdown';
import { ReferenceIcon } from './ReferenceIcon';
import { BackgroundTaskContext, taskRun, taskStepStatus, type TaskRun } from './task-run';
import { TaskStep } from './task-step';
import { editStat } from './tool-output';
import { toolEntry, toolStepContent } from './tool-views';

type ChatParts = NonNullable<WorkspaceChat['messages'][number]['parts']>;
type Step = { result: AgentToolResult; run?: TaskRun; status: ToolStepStatus };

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

function ChatToolGroup({ results, live }: { results: AgentToolResult[]; live: boolean }) {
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
  const failed = steps.filter(({ status }) => status === 'error').length;
  const interrupted = steps.some(({ status }) => status === 'interrupted');
  const counts = !current && editTotals(results);
  const single = steps.length === 1 ? steps[0] : undefined;
  if (single?.run) return <TaskStep result={single.result} run={single.run} />;
  const entry = toolEntry(current?.result.name ?? results[0]!.name);
  const detail = single && toolStepContent(entry, single.result, single.status);
  let summary: string;
  if (current) {
    summary = [entry.doing, entry.target(current.result).text].filter(Boolean).join(' ');
  } else {
    const completed = !failed && !interrupted && results[0]?.name !== 'task';
    summary = (completed ? '已' : '') + summarize(results);
  }
  return (
    <ToolGroup
      icon={entry.icon}
      running={Boolean(current)}
      meta={
        failed ? (
          `${failed} 项失败`
        ) : interrupted ? (
          '未完成'
        ) : counts ? (
          <DiffStat counts={counts} hideZero />
        ) : (
          detail?.meta
        )
      }
      summary={summary}
      tone={failed ? 'danger' : current ? 'accent' : 'neutral'}
    >
      {single ? detail?.body : steps.map((step) => <ChatToolStep key={step.result.id} {...step} />)}
    </ToolGroup>
  );
}

export function ReplyTrace({
  parts,
  live,
  renderText,
}: {
  parts: ChatParts;
  live: boolean;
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
  return (
    <Trace>
      {blocks.map(({ key, part }) =>
        part.type === 'tools' ? (
          <ChatToolGroup key={key} live={live} results={part.results} />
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
    </Trace>
  );
}
