import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Ellipsis, Play, Plus, Timer } from 'lucide-react';
import { defineView, type NoticeKind, type PageDefinition } from '../../../app/module';
import { errorMessage } from '../../../core/protocol/contract';
import { Alert } from '../../../ui/alert';
import { Button } from '../../../ui/button';
import { ConfirmDialog } from '../../../ui/dialog';
import { EmptyState } from '../../../ui/empty-state';
import { cn } from '../../../ui/lib/cn';
import { PanelHeader } from '../../../ui/panel-header';
import { Resizable, useResizableWidth } from '../../../ui/resizable';
import { showToast } from '../../../ui/toast';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '../../../ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../ui/dropdown-menu';
import { ChatTab } from '../../chat/view';
import type { AutomationRun, AutomationTask } from '../contract';
import { TaskEditor, automationClient, Choice, repeatLabels } from './TaskEditor';

const statusLabels = { running: '运行中', completed: '已完成', failed: '失败', stopped: '已停止' };
function report(reason: unknown) {
  showToast({ variant: 'error', title: '自动化操作失败', description: errorMessage(reason) });
}
function AutomationPage({
  kinds,
  target,
  drawer,
}: React.ComponentProps<PageDefinition<'automation'>['component']> & {
  kinds: Record<string, NoticeKind>;
}) {
  const { data, error } = useQuery({
    queryKey: ['automation', 'state'],
    queryFn: () => automationClient.state(),
  });
  const [taskId, setTaskId] = useState(target.taskId);
  const [sessionId, setSessionId] = useState(target.sessionId);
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
  function select(id: string) {
    setTaskId(id);
    setSessionId(undefined);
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
        className="grid grid-cols-[minmax(0,1fr)] content-start gap-0.5 overflow-y-auto overflow-x-hidden p-2"
      >
        {[true, false].map((enabled) => {
          const group = tasks.filter((item) => item.enabled === enabled);
          return (
            group.length > 0 && (
              <section key={String(enabled)}>
                <h2 className="px-2 pb-1 pt-2 text-xs text-ink-3">
                  {enabled ? '已启用' : '已暂停'}
                </h2>
                <ul className="grid content-start gap-0.5">
                  {group.map((item) => {
                    const selected = item.id === task?.id;
                    const lastRun = lastRunByTask.get(item.id);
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
                                'group flex items-center gap-1 rounded-control pr-1 transition-colors duration-base',
                                selected ? 'bg-selected' : 'hover:bg-hover',
                              )}
                            >
                              <button
                                aria-current={selected ? 'page' : undefined}
                                className="min-w-0 flex-1 rounded-control py-1.5 pl-2 pr-1 text-left"
                                onClick={() => select(item.id)}
                              >
                                <span className="flex items-center gap-1.5">
                                  {lastRun?.status === 'running' && (
                                    <span
                                      className="size-1.5 shrink-0 rounded-full bg-accent"
                                      title="运行中"
                                    />
                                  )}
                                  {lastRun?.status === 'failed' && (
                                    <span
                                      className="size-1.5 shrink-0 rounded-full bg-danger"
                                      title="上次运行失败"
                                    />
                                  )}
                                  <span
                                    className={cn(
                                      'block truncate group-hover:text-ink',
                                      selected ? 'font-medium text-ink' : 'text-ink-2',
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
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    aria-label={`任务操作：${item.name}`}
                                    className="opacity-0 transition-opacity duration-fast group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100"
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
                                      variant={a.label === '删除' ? 'destructive' : 'default'}
                                    >
                                      {a.label}
                                    </DropdownMenuItem>
                                  ))}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          </ContextMenuTrigger>
                          <ContextMenuContent>
                            {actions.map((a) => (
                              <ContextMenuItem
                                key={a.label}
                                onSelect={a.action}
                                variant={a.label === '删除' ? 'destructive' : 'default'}
                              >
                                {a.label}
                              </ContextMenuItem>
                            ))}
                          </ContextMenuContent>
                        </ContextMenu>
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
          <aside className="hidden shrink-0 bg-page md:block" style={{ width: sidebarWidth.width }}>
            {sidebar}
          </aside>
          <Resizable
            className="hidden md:block"
            defaultValue={256}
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
            <PanelHeader size="lg">
              <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
                {task.name}
              </h2>
              {run && (
                <div className="max-w-64 min-w-0">
                  <Choice
                    label="运行记录"
                    quiet
                    value={run.sessionId}
                    options={runs.map((item) => [
                      item.sessionId,
                      new Date(item.startedAt).toLocaleString() + ' · ' + statusLabels[item.status],
                    ])}
                    change={setSessionId}
                  />
                </div>
              )}
            </PanelHeader>
            {run ? (
              <>
                {run.error && <Alert className="m-3">{run.error}</Alert>}
                <ChatTab key={run.sessionId} tabId={`chat:${run.sessionId}`} groupId="automation" />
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
        <TaskEditor
          kinds={kinds}
          task={editor === 'new' ? undefined : editor}
          close={() => setEditor(null)}
          saved={(id) => {
            select(id);
            setEditor(null);
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          title="删除任务？"
          description={deleting.name}
          confirmLabel="删除"
          destructive
          onConfirm={() =>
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
export function automationView(kinds: Record<string, NoticeKind>) {
  return defineView({
    pages: {
      automation: {
        nav: { label: '自动化', icon: Timer },
        drawer: true,
        component: (props) => <AutomationPage {...props} kinds={kinds} />,
      },
    },
    notices: { automation: { label: '自动化', icon: Timer } },
  });
}
