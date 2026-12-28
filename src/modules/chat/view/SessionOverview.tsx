import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { GalleryVerticalEnd, MessageSquareDot, Plus } from 'lucide-react';
import type { SubagentDetails, WorkspaceChat } from '../../../core/protocol/agent';
import { BackgroundTasks, type BackgroundTaskItem } from '../../../ui/agent/background-tasks';
import { ErrorCard } from '../../../ui/agent/error-card';
import { Badge } from '../../../ui/badge';
import { Button } from '../../../ui/button';
import { Collapsible, CollapsibleChevron } from '../../../ui/collapsible';
import { useAfterMenuClose } from '../../../ui/dropdown-menu';
import { friendlyError } from '../../../ui/lib/friendly-error';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '../../../ui/popover';
import { Skeleton } from '../../../ui/skeleton';
import { StatusDot } from '../../../ui/status-dot';
import { Tooltip } from '../../../ui/tooltip';
import { useChatTabSource } from './chat-source';
import { agentClient } from './client';
import { formatDuration } from './format-duration';
import { useImagePreview } from './MessageImage';
import { ReferenceIcon } from './ReferenceIcon';
import { sessionResources, type SessionResource } from './session-resources';
import { openSidechat, useSessions } from './sessions';
import { backgroundTaskState, isSubagentCall, TASK_STATUS_LABEL, taskRun } from './task-run';
import { openSubagent } from './tool-views';

const agentRunLabel = { running: '运行中', interrupted: '未完成', unknown: '已结束' } as const;

function SidechatRow({ parentId, id, title }: { parentId: string; id: string; title: string }) {
  const { navigate } = useChatTabSource();
  const label = useSessions((state) => state.chats[id]?.sidechat?.title ?? title);
  const running = useSessions((state) => state.chats[id]?.running);
  return (
    <li>
      <PopoverClose asChild>
        <Button
          variant="ghost"
          className="h-9 w-full justify-start gap-2 px-2 font-normal text-ink"
          title={label}
          onClick={() => void openSidechat(navigate, parentId, { sessionId: id })}
        >
          <MessageSquareDot className="size-3.5 text-ink-3" />
          <span className="truncate">{label}</span>
          {running && <span className="ml-auto shrink-0 text-xs text-ink-3">回答中…</span>}
        </Button>
      </PopoverClose>
    </li>
  );
}

function Sidechats({ parentId, onCreate }: { parentId: string; onCreate: () => void }) {
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ['chat', 'sidechats', parentId],
    queryFn: () => agentClient['list-sidechats']({ parentId }),
    gcTime: 0,
  });
  return (
    <section aria-label="旁问">
      <div className="flex h-7 items-center gap-1.5 pl-2 pr-1 text-xs font-medium text-ink-3">
        旁问
        {data && data.length > 0 && (
          <Badge variant="count" className="bg-fill text-ink-2" count={data.length} />
        )}
        <Tooltip content="新建旁问（/btw）">
          <PopoverClose asChild>
            <Button
              variant="ghost"
              size="xs"
              className="ml-auto"
              aria-label="新建旁问"
              onClick={onCreate}
            >
              <Plus className="size-3.5" />
              新建
            </Button>
          </PopoverClose>
        </Tooltip>
      </div>
      {isPending ? (
        <div role="status" aria-label="正在加载旁问" className="flex h-9 items-center gap-2 px-2">
          <Skeleton className="size-3.5" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      ) : isError ? (
        <ErrorCard className="my-1" reason={friendlyError(error)} onRetry={() => void refetch()} />
      ) : data.length === 0 ? (
        <p className="px-2 py-1.5 text-xs text-ink-3">选中回复中的文字也能发起旁问</p>
      ) : (
        <ul className="max-h-64 overflow-y-auto">
          {data.map((item) => (
            <SidechatRow key={item.id} parentId={parentId} {...item} />
          ))}
        </ul>
      )}
    </section>
  );
}

function OverviewSection({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(true);
  return (
    <section className="mt-1.5 border-t border-line pt-1.5" aria-label={title}>
      <Button
        aria-expanded={expanded}
        className="w-full justify-start gap-1.5 px-2 text-ink-3 aria-expanded:bg-transparent aria-expanded:hover:bg-hover"
        onClick={() => setExpanded(!expanded)}
        size="sm"
        variant="ghost"
      >
        {title}
        <Badge variant="count" className="bg-fill text-ink-2" count={count} />
        <CollapsibleChevron open={expanded} />
      </Button>
      <Collapsible open={expanded}>
        <div className="max-h-64 overflow-y-auto">{children}</div>
      </Collapsible>
    </section>
  );
}

function ImageThumbnail({ id, title }: { id: string; title: string }) {
  const url = useImagePreview(id);
  return url ? (
    <img alt="" src={url} className="size-4 shrink-0 rounded-chip object-cover" />
  ) : (
    <ReferenceIcon kind="file" title={title} className="size-4 shrink-0 text-ink-3" />
  );
}

function Resources({
  messages,
  onOpen,
}: {
  messages: WorkspaceChat['messages'];
  onOpen: (item: SessionResource) => void;
}) {
  const resources = sessionResources(messages);
  if (!resources.size) return null;
  return (
    <OverviewSection title="资源" count={resources.size}>
      <ul>
        {Array.from(resources, ([id, item]) => (
          <li key={id}>
            <PopoverClose asChild>
              <Button
                variant="ghost"
                className="h-9 w-full justify-start gap-2 px-2 font-normal text-ink"
                title={item.kind === 'file' && item.imageId ? item.title : item.key || item.title}
                disabled={!item.key}
                onClick={() => onOpen(item)}
              >
                {item.kind === 'file' && item.imageId ? (
                  <ImageThumbnail id={item.imageId} title={item.title} />
                ) : (
                  <ReferenceIcon
                    kind={item.kind}
                    title={item.title}
                    className="size-4 shrink-0 text-ink-3"
                  />
                )}
                <span className="truncate">{item.title}</span>
                {item.hint && (
                  <span className="ml-auto max-w-28 shrink-0 truncate text-xs text-ink-3">
                    {item.hint}
                  </span>
                )}
              </Button>
            </PopoverClose>
          </li>
        ))}
      </ul>
    </OverviewSection>
  );
}

function OverviewTasks({
  chat,
  onStopTask,
  onOpenSubagent,
}: {
  chat: WorkspaceChat;
  onStopTask: (taskId: string) => void;
  onOpenSubagent: (id: string) => void;
}) {
  const tasks = chat.tasks ?? [];
  const commands = tasks.filter((task) => task.kind === 'bash');
  const agents: BackgroundTaskItem[] = tasks.filter((task) => task.kind === 'subagent');
  if (chat.subagents?.length) {
    // 用子会话决定归属，用最近一次调用和完成通知决定状态。续接同一个子 Agent 只显示一行。
    const background = backgroundTaskState(chat);
    const labels = new Map<string, string>();
    for (const message of chat.messages) {
      for (const result of message.toolResults ?? []) {
        if (!isSubagentCall(result.name)) continue;
        const details = result.output?.details as SubagentDetails | undefined;
        if (!details) continue;
        const run = taskRun(result, !!chat.running, background);
        if (!run) continue;
        labels.set(
          details.taskId,
          run.kind === 'ended' ? TASK_STATUS_LABEL[run.status] : agentRunLabel[run.kind],
        );
      }
    }
    for (const { id, title } of chat.subagents) {
      if (background.running.has(id)) continue;
      agents.push({ kind: 'subagent', id, label: title, statusLabel: labels.get(id) ?? '查看' });
    }
  }
  return (
    <>
      {[
        { title: '子 Agent', items: agents },
        { title: '后台任务', items: commands },
      ].map(
        ({ title, items }) =>
          items.length > 0 && (
            <OverviewSection key={title} title={title} count={items.length}>
              <BackgroundTasks
                tasks={items}
                formatElapsed={formatDuration}
                onStop={onStopTask}
                onOpenSubagent={onOpenSubagent}
              />
            </OverviewSection>
          ),
      )}
    </>
  );
}

export function SessionOverview({
  sessionId,
  chat,
  onStopTask,
}: {
  sessionId: string;
  chat: WorkspaceChat;
  onStopTask: (taskId: string) => void;
}) {
  const { navigate, referenceSource } = useChatTabSource();
  const [open, setOpen] = useState(false);
  const tasks = chat.tasks ?? [];
  const afterClose = useAfterMenuClose();
  // 面板挂在页面顶层，标题栏变窄隐藏入口时也要一并关闭。
  const observeTrigger = (button: HTMLButtonElement | null) => {
    if (!button || !open) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width === 0) setOpen(false);
    });
    observer.observe(button);
    return () => observer.disconnect();
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content={tasks.length ? `对话资料 · ${tasks.length} 个后台任务运行中` : '对话资料'}>
        <PopoverTrigger asChild>
          <Button
            ref={observeTrigger}
            aria-label="对话资料"
            className="relative @max-xs:hidden"
            size="icon-sm"
            variant="ghost"
          >
            <GalleryVerticalEnd />
            {tasks.length > 0 && <StatusDot className="absolute top-1 right-1" tone="success" />}
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="end"
        aria-label="对话资料"
        className="w-xs p-2"
        onCloseAutoFocus={afterClose.onCloseAutoFocus}
      >
        <Sidechats
          parentId={sessionId}
          onCreate={() => afterClose.defer(() => void openSidechat(navigate, sessionId))}
        />
        <Resources
          messages={chat.messages}
          onOpen={(item) =>
            afterClose.defer(() => referenceSource?.openResource?.(sessionId, item))
          }
        />
        <OverviewTasks
          chat={chat}
          onStopTask={onStopTask}
          onOpenSubagent={(id) => {
            setOpen(false);
            void openSubagent(id, navigate);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
