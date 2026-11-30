import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Ellipsis, Plus, Timer } from 'lucide-react';
import { defineView, type NoticeKind, type PageDefinition } from '../../../app/module';
import { errorMessage } from '../../../core/protocol/contract';
import { Button } from '../../../ui/button';
import { ConfirmDialog } from '../../../ui/dialog';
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
import type { AutomationTask } from '../contract';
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
  const tasks = data?.tasks ?? [];
  const task = tasks.find((item) => item.id === taskId) ?? tasks[0];
  const runs = data?.runs.filter((run) => run.taskId === task?.id) ?? [];
  const run = runs.find((item) => item.sessionId === sessionId) ?? runs[0];
  function select(id: string) {
    setTaskId(id);
    setSessionId(undefined);
    drawer?.close();
  }
  const sidebar = (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto p-3">
      <div className="flex items-center justify-between">
        <h1 className="font-semibold">自动化</h1>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="新建任务"
          onClick={() => setEditor('new')}
        >
          <Plus />
        </Button>
      </div>
      {[true, false].map((enabled) => {
        const group = tasks.filter((item) => item.enabled === enabled);
        return (
          group.length > 0 && (
            <section key={String(enabled)}>
              <h2 className="my-2 text-xs text-ink-3">{enabled ? '已启用' : '已暂停'}</h2>
              {group.map((item) => {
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
                  <ContextMenu key={item.id}>
                    <ContextMenuTrigger asChild>
                      <div
                        className={
                          'group flex items-center rounded-control px-2 ' +
                          (item.id === task?.id ? 'bg-hover' : 'hover:bg-hover')
                        }
                      >
                        <button
                          className="min-w-0 flex-1 py-2 text-left"
                          onClick={() => select(item.id)}
                        >
                          <span className="block truncate text-sm">{item.name}</span>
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
                            <Button aria-label="任务操作" variant="ghost" size="icon-xs">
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
                );
              })}
            </section>
          )
        );
      })}
    </div>
  );
  return (
    <div className="flex h-full min-h-0 w-full">
      {drawer ? (
        createPortal(sidebar, drawer.container)
      ) : (
        <aside className="hidden w-64 shrink-0 border-r border-line md:block">{sidebar}</aside>
      )}
      <main className="flex min-w-0 flex-1 flex-col">
        {task ? (
          <>
            <header className="flex items-center justify-between gap-2 border-b border-line p-3">
              <h2 className="min-w-0 truncate font-semibold">{task.name}</h2>
              {run && (
                <div className="max-w-64 min-w-0">
                  <Choice
                    label="运行记录"
                    value={run.sessionId}
                    options={runs.map((item) => [
                      item.sessionId,
                      new Date(item.startedAt).toLocaleString() + ' · ' + statusLabels[item.status],
                    ])}
                    change={setSessionId}
                  />
                </div>
              )}
            </header>
            {run ? (
              <>
                {run.error && (
                  <p className="p-3 text-sm" role="alert">
                    {run.error}
                  </p>
                )}
                <ChatTab key={run.sessionId} tabId={`chat:${run.sessionId}`} groupId="automation" />
              </>
            ) : (
              <div className="m-auto">
                <Button onClick={() => void automationClient.run(task.id).catch(report)}>
                  立即运行
                </Button>
              </div>
            )}
          </>
        ) : (
          <div className="m-auto">
            {error ? (
              <p role="alert">{errorMessage(error)}</p>
            ) : (
              <Button onClick={() => setEditor('new')}>
                <Plus />
                新建任务
              </Button>
            )}
          </div>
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
