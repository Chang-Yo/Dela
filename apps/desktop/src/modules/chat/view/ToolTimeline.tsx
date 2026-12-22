import { use, type ReactNode } from 'react';
import { Layers } from 'lucide-react';
import type { AgentToolResult, WorkspaceChat } from '@dela-agent/platform/protocol/agent';
import { Reasoning } from '../../../ui/agent/reasoning';
import { ToolGroup } from '../../../ui/agent/tool-group';
import { ToolStep, type ToolStepStatus } from '../../../ui/agent/tool-step';
import { Trace, type TraceFold } from '../../../ui/agent/trace';
import { formatDuration } from './format-duration';
import { ChatMarkdown } from './markdown';
import { ReferenceIcon } from './ReferenceIcon';
import { BackgroundTaskContext, taskRun } from './task-run';
import { TaskStep } from './task-step';
import { toolEntry, toolStepContent } from './tool-views';

// 思考与工具步骤按发生顺序夹在正文之间。整轮折叠后，仍在运行的任务由折叠行尾报出。

type ChatParts = NonNullable<WorkspaceChat['messages'][number]['parts']>;
type Part = ChatParts[number];

function ChatToolStep({ result, live }: { result: AgentToolResult; live: boolean }) {
  const run = taskRun(result, live, use(BackgroundTaskContext));
  if (run) return <TaskStep result={result} run={run} />;
  const failed = Boolean(result.output?.isError);
  const status: ToolStepStatus =
    live && result.finishedAt === undefined
      ? 'running'
      : failed
        ? 'error'
        : !live && result.finishedAt === undefined
          ? 'interrupted'
          : 'done';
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
            session={false}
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

function summarize(results: AgentToolResult[]): string {
  const counts = new Map<string, number>();
  for (const result of results) counts.set(result.name, (counts.get(result.name) ?? 0) + 1);
  return [...counts]
    .map(([name, count]) => `${toolEntry(name).done} ${count} ${toolEntry(name).noun}`)
    .join('，');
}

// 步骤少时折叠省不了几行，却多一次点击。
const FOLD_MIN_STEPS = 4;

/** live 是整条回复是否在运行；正在增长的最后一组不折叠。 */
function ChatToolGroup({
  results,
  live,
  last,
}: {
  results: AgentToolResult[];
  live: boolean;
  last: boolean;
}) {
  const tasks = use(BackgroundTaskContext);
  const fold = !(live && last) && results.length >= FOLD_MIN_STEPS;
  const running = results.some((result) => taskRun(result, live, tasks)?.kind === 'running');
  const failed = results.some((result) => result.output?.isError);
  return (
    <ToolGroup
      icon={<Layers />}
      meta={running ? '运行中' : failed ? '有失败' : undefined}
      summary={fold ? summarize(results) : undefined}
      tone={running ? 'accent' : failed ? 'danger' : 'neutral'}
    >
      {results.map((result, index) => (
        <ChatToolStep key={`${result.id}:${index}`} live={live} result={result} />
      ))}
    </ToolGroup>
  );
}

/** 回复正文与轨迹：相邻工具合并为一块；块 key 取首个 part 的索引，流式增长不重建。 */
export function ReplyTrace({
  parts,
  live,
  startedAt,
  finishedAt,
  renderText,
}: {
  parts: ChatParts;
  live: boolean;
  /** 本轮的起止时刻（用户发问到回复落定）；旧会话没有，折叠行只报状态。 */
  startedAt?: number;
  finishedAt?: number;
  renderText?: (text: string) => ReactNode;
}) {
  const tasks = use(BackgroundTaskContext);
  const blocks: { key: number; part: Part }[] = [];
  parts.forEach((part, index) => {
    const last = blocks.at(-1);
    if (part.type === 'tools' && last?.part.type === 'tools')
      blocks[blocks.length - 1] = {
        key: last.key,
        part: { type: 'tools', results: [...last.part.results, ...part.results] },
      };
    else if (part.type === 'tools' ? part.results.length : part.text.trim())
      blocks.push({ key: index, part });
  });
  const lastIndex = blocks.length - 1;
  const renderBlock = ({ part }: (typeof blocks)[number], index: number) => {
    const blockLive = live && index === lastIndex;
    if (part.type === 'text')
      return (
        <div
          data-assistant-body
          className="my-3 min-w-0 font-content text-sm leading-7 text-ink first:mt-0"
        >
          {renderText ? (
            renderText(part.text)
          ) : (
            <ChatMarkdown animated={false}>{part.text}</ChatMarkdown>
          )}
        </div>
      );
    if (part.type === 'reasoning')
      return (
        <Reasoning
          label={
            part.startedAt !== undefined && part.finishedAt !== undefined
              ? `思考了 ${formatDuration(part.finishedAt - part.startedAt)}`
              : undefined
          }
          live={blockLive}
        >
          {part.text}
        </Reasoning>
      );
    return <ChatToolGroup last={index === lastIndex} live={live} results={part.results} />;
  };
  const foldable = !live && blocks.length > 1 && blocks[lastIndex]!.part.type === 'text';
  let fold: TraceFold | undefined;
  if (foldable) {
    const results = blocks.flatMap(({ part }) => (part.type === 'tools' ? part.results : []));
    const duration =
      startedAt !== undefined && finishedAt !== undefined && finishedAt > startedAt
        ? formatDuration(finishedAt - startedAt)
        : null;
    const running = results.filter(
      (result) => taskRun(result, live, tasks)?.kind === 'running',
    ).length;
    fold = {
      label: `${results.length ? '已处理' : '已思考'}${duration ? ` · 用时 ${duration}` : ''}`,
      meta: running ? `${running} 个后台任务运行中` : undefined,
      tone: 'accent',
    };
  }
  return (
    <Trace
      blocks={blocks.map((block, index) => ({ key: block.key, node: renderBlock(block, index) }))}
      fold={fold}
    />
  );
}
