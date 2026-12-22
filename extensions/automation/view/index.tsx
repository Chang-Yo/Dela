import type { AutomationHost } from '../../../host/inner-views';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Clock, Ellipsis, Play, Plus, Timer } from 'lucide-react';
import { CollapsibleChevron } from '@dela-internal/components/collapsible-chevron';

import { defineView, type NoticeKind, type PageDefinition } from '../../../host/module';
import { errorMessage } from '@dela-agent/platform/contract';
import { Alert } from '@kynthos/ui/Alert';
import { Button } from '@kynthos/ui/Button';
import { AlertDialog } from '@kynthos/ui/AlertDialog';

import { EmptyState } from '@kynthos/ui/EmptyState';
import { cn } from '@dela-internal/components/lib/cn';
import { PanelHeader } from '@kynthos/ui/PanelHeader';
import { useResizableWidth } from '@dela-internal/components/hooks/use-resizable-width';
import { Resizable } from '@kynthos/ui/Resizable';
import { showToast } from '@dela-internal/components/toaster';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@kynthos/ui/ContextMenu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@kynthos/ui/DropdownMenu';
import type { AutomationRun, AutomationTask } from '../contract';
import { TaskEditor, automationClient, repeatLabels } from './TaskEditor';

const stateQuery = {
  queryKey: ['automation', 'state'],
  queryFn: () => automationClient.state(),
  // 主进程推送每次变更，同一份快照供导航和页面使用。
  staleTime: Infinity,
};

function SessionMarker({ sessionId }: { sessionId: string }) {
  const { data } = useQuery({
    ...stateQuery,
    select: (state) => state.runs.some((run) => run.sessionId === sessionId),
  });
  return data ? <Clock className="size-3 shrink-0 text-ink-3" aria-label="定时任务会话" /> : null;
}

const statusLabels = { running: '运行中', completed: '已完成', failed: '失败', stopped: '已停止' };
// 状态点与主导航会话行的运行徽标同款：运行中呼吸、成功绿、失败红、停止灰。
const runDot = {
  running: 'bg-accent animate-pulse',
  completed: 'bg-success',
  failed: 'bg-danger',
  stopped: 'bg-ink-3',
} as const;
function report(reason: unknown) {
  showToast({ variant: 'error', title: '自动化操作失败', description: errorMessage(reason) });
}
function AutomationPage({
  kinds,
  host,
  target,
  drawer,
}: React.ComponentProps<PageDefinition<'automation'>['component']> & {
  kinds: Record<string, NoticeKind>;
  host: AutomationHost;
}) {
  const { ChatTab, Projects } = host;
  const { data, error } = useQuery(stateQuery);
  const [taskId, setTaskId] = useState(target.taskId);
  const [sessionId, setSessionId] = useState(target.sessionId);
  const [expanded, setExpanded] = useState<string | null>(target.taskId ?? null);
  const [editor, setEditor] = useState<AutomationTask | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AutomationTask | null>(null);
  const [width, setWidth] = useState(256);
  const sidebarWidth = useResizableWidth(width, setWidth);
  const tasks = data?.tasks ?? [];
  const task = tasks.find((item) => item.id === taskId) ?? tasks[0];
  const runs = data?.runs.filter((run) => run.taskId === task?.id) ?? [];
  const run = runs.find((item) => item.sessionId === sessionId) ?? runs[0];
  // 侧栏行的状态点只看每个任务最近一次运行；runs 不保证按时间排序，这里自己取最新。
  const lastRunByTask = new Map<string, AutomationRun>();
  for (const item of data?.runs ?? []) {
    const current = lastRunByTask.get(item.taskId);
    if (!current || item.startedAt > current.startedAt) lastRunByTask.set(item.taskId, item);
  }
  function select(id: string, runSessionId?: string) {
    setTaskId(id);
    setSessionId(runSessionId);
    drawer?.close();
  }
  const sidebar = (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader variant="plain" size="lg">
        <h1 className="truncate text-sm font-semibold text-ink">自动化</h1>
        <div className="flex-1" />
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="新建任务"
          title="新建任务"
          onClick={() => setEditor('new')}
        >
          <Plus />
        </Button>
      </PanelHeader>
      <nav
        aria-label="自动化任务"
        className="grid grid-cols-[minmax(0,1fr)] content-start gap-px overflow-y-auto overflow-x-hidden p-2"
      >
        {[true, false].map((enabled) => {
          const group = tasks.filter((item) => item.enabled === enabled);
          return (
            group.length > 0 && (
              <section key={String(enabled)}>
                <h2 className="px-2 pb-1 pt-2 text-xs font-medium text-ink-3">
                  {enabled ? '已启用' : '已暂停'}
                </h2>
                <ul className="grid content-start gap-px">
                  {group.map((item) => {
                    const selected = item.id === task?.id;
                    const lastRun = lastRunByTask.get(item.id);
                    // 子行按会话分组：runs 本身按 startedAt 倒序，首个出现即该会话最近一次。
                    const sessions = new Map<string, AutomationRun>();
                    for (const entry of data?.runs ?? []) {
                      if (entry.taskId === item.id && !sessions.has(entry.sessionId))
                        sessions.set(entry.sessionId, entry);
                    }
                    // 展开且子行已高亮时任务行不再叠加底色：位置强调只落在最深的一个可见行上。
                    const expandedHere = expanded === item.id;
                    const childShown = selected && expandedHere && run !== undefined;
                    const actions = [
                      {
                        label: item.enabled ? '暂停' : '恢复',
                        action: () =>
                          void automationClient
                            .enable({ id: item.id, enabled: !item.enabled })
                            .catch(report),
                      },
                      {
                        label: '立即运行',
                        action: () => {
                          select(item.id);
                          void automationClient.run(item.id).catch(report);
                        },
                      },
                      { label: '编辑', action: () => setEditor(item) },
                      { label: '删除', action: () => setDeleting(item) },
                    ];
                    return (
                      <li key={item.id}>
                        <ContextMenu>
                          <ContextMenuTrigger asChild>
                            <div
                              className={cn(
                                'group relative flex items-center gap-2.5 rounded-control pl-1.5 pr-1 transition-colors duration-base',
                                selected && !childShown ? 'bg-selected' : 'hover:bg-hover',
                              )}
                            >
                              {sessions.size > 0 ? (
                                <button
                                  aria-expanded={expandedHere}
                                  aria-label={`${expandedHere ? '收起' : '展开'} ${item.name} 的运行记录`}
                                  className="grid size-4 shrink-0 place-items-center text-ink-3"
                                  onClick={() => setExpanded(expandedHere ? null : item.id)}
                                >
                                  <CollapsibleChevron open={expandedHere} />
                                </button>
                              ) : (
                                <span className="size-4 shrink-0" />
                              )}
                              <button
                                aria-current={selected ? 'page' : undefined}
                                className="min-w-0 flex-1 rounded-control py-1.5 pr-1 text-left"
                                onClick={() => select(item.id)}
                              >
                                <span className="flex items-center gap-1.5">
                                  {lastRun?.status === 'running' && (
                                    <span
                                      role="img"
                                      aria-label="运行中"
                                      title="运行中"
                                      className="size-1.5 shrink-0 rounded-full bg-accent animate-pulse"
                                    />
                                  )}
                                  {lastRun?.status === 'failed' && (
                                    <span
                                      role="img"
                                      aria-label="上次运行失败"
                                      title="上次运行失败"
                                      className="size-1.5 shrink-0 rounded-full bg-danger"
                                    />
                                  )}
                                  <span
                                    className={cn(
                                      'block break-words group-hover:text-ink',
                                      selected && !childShown
                                        ? 'font-medium text-ink'
                                        : 'text-ink-2',
                                    )}
                                  >
                                    {item.name}
                                  </span>
                                </span>
                                <span className="block truncate text-xs text-ink-3">
                                  {item.nextAt
                                    ? new Date(item.nextAt).toLocaleString([], {
                                        month: 'numeric',
                                        day: 'numeric',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      }) + ' · '
                                    : ''}
                                  {item.trigger.kind === 'interval'
                                    ? '每 ' + item.trigger.minutes + ' 分钟'
                                    : repeatLabels[item.trigger.kind]}
                                </span>
                              </button>
                              <div
                                className={cn(
                                  'pointer-events-none absolute right-1 flex items-center gap-0.5 opacity-0 transition-opacity duration-base group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 has-[[data-state=open]]:pointer-events-auto has-[[data-state=open]]:opacity-100 max-md:pointer-events-auto max-md:opacity-100',
                                  selected && !childShown ? 'bg-selected' : 'bg-hover',
                                )}
                              >
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button
                                      aria-label={`任务操作：${item.name}`}
                                      size="icon-xs"
                                      variant="ghost"
                                    >
                                      <Ellipsis />
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent>
                                    {actions.map((a) => (
                                      <DropdownMenuItem
                                        key={a.label}
                                        onSelect={a.action}
                                        variant={a.label === '删除' ? 'danger' : 'default'}
                                      >
                                        {a.label}
                                      </DropdownMenuItem>
                                    ))}
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                            </div>
                          </ContextMenuTrigger>
                          <ContextMenuContent>
                            {actions.map((a) => (
                              <ContextMenuItem
                                key={a.label}
                                onSelect={a.action}
                                variant={a.label === '删除' ? 'danger' : 'default'}
                              >
                                {a.label}
                              </ContextMenuItem>
                            ))}
                          </ContextMenuContent>
                        </ContextMenu>
                        {expandedHere && (
                          <ul className="grid content-start gap-px pb-1">
                            {[...sessions.values()].map((entry) => {
                              const active =
                                selected && run !== undefined && entry.sessionId === run.sessionId;
                              return (
                                <li key={entry.sessionId}>
                                  <button
                                    aria-current={active ? 'page' : undefined}
                                    className={cn(
                                      'flex h-7 w-full min-w-0 items-center gap-2 rounded-control pl-8 pr-2 text-left text-xs transition-colors duration-base',
                                      active
                                        ? 'bg-selected font-medium text-ink'
                                        : 'text-ink-3 hover:bg-hover hover:text-ink-2',
                                    )}
                                    onClick={() => select(item.id, entry.sessionId)}
                                  >
                                    <span
                                      role="img"
                                      aria-label={statusLabels[entry.status]}
                                      title={statusLabels[entry.status]}
                                      className={cn(
                                        'size-1.5 shrink-0 rounded-full',
                                        runDot[entry.status],
                                      )}
                                    />
                                    <span className="truncate">
                                      {new Date(entry.startedAt).toLocaleString([], {
                                        month: 'numeric',
                                        day: 'numeric',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })}
                                    </span>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )
          );
        })}
      </nav>
    </div>
  );
  return (
    <div className="flex h-full min-h-0 w-full">
      {drawer ? (
        createPortal(sidebar, drawer.container)
      ) : (
        <>
          <aside
            id="automation-sidebar"
            className="hidden shrink-0 bg-page md:block"
            style={{ width: sidebarWidth.width }}
          >
            {sidebar}
          </aside>
          <Resizable
            className="hidden w-1 md:flex"
            controlsId="automation-sidebar"
            resetValue={256}
            label="调整任务列表宽度"
            max={360}
            min={200}
            value={sidebarWidth.width}
            onResizingChange={sidebarWidth.onResizingChange}
            onValueChange={sidebarWidth.onValueChange}
          />
        </>
      )}
      <main className="flex min-w-0 flex-1 flex-col">
        {error ? (
          <Alert className="m-3">{errorMessage(error)}</Alert>
        ) : data === undefined ? (
          <p className="m-auto py-8 text-sm text-ink-3">正在加载…</p>
        ) : task ? (
          <>
            {run ? (
              <>
                {run.error && <Alert className="m-3">{run.error}</Alert>}
                <ChatTab key={run.sessionId} tabId={`chat:${run.sessionId}`} />
              </>
            ) : (
              <EmptyState
                className="flex-1"
                icon={Play}
                title="还没有运行记录"
                action={
                  <Button onClick={() => void automationClient.run(task.id).catch(report)}>
                    立即运行
                  </Button>
                }
              />
            )}
          </>
        ) : (
          <EmptyState
            className="flex-1"
            icon={Timer}
            title="还没有自动化任务"
            action={
              <Button onClick={() => setEditor('new')}>
                <Plus />
                新建任务
              </Button>
            }
          />
        )}
      </main>
      {editor && (
        <Projects>
          {(entries) => (
            <TaskEditor
              host={host}
              entries={entries}
              kinds={kinds}
              task={editor === 'new' ? undefined : editor}
              close={() => setEditor(null)}
              saved={(id) => {
                select(id);
                setEditor(null);
              }}
            />
          )}
        </Projects>
      )}
      {deleting && (
        <AlertDialog
          cancelLabel="取消"
          open
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          title="删除任务？"
          description={deleting.name}
          actionLabel="删除"

          onAction={() =>
            void automationClient
              .remove(deleting.id)
              .then(() => setDeleting(null))
              .catch(report)
          }
        />
      )}
    </div>
  );
}
export function automationView(host: AutomationHost) {
  const { Notices } = host;
  return defineView({
    pages: {
      automation: {
        nav: { label: '自动化', icon: Timer },
        drawer: true,
        component: (props) => (
          <Notices>{(kinds) => <AutomationPage {...props} host={host} kinds={kinds} />}</Notices>
        ),
      },
    },
    sessionMarker: SessionMarker,
    notices: { automation: { label: '自动化', icon: Timer } },
  });
}
