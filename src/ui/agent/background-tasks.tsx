import { Bot, Layers, Square, SquareTerminal } from 'lucide-react';
import { cn } from '../lib/cn';
import { Button } from '../button';
import { Popover, PopoverContent, PopoverTrigger } from '../popover';
import { Tooltip } from '../tooltip';
import { useNow } from '../hooks/use-now';

type BackgroundTaskItem = {
  id: string;
  kind: 'bash' | 'subagent';
  label: string;
  startedAt: number;
};

type BackgroundTaskActions = {
  onStop: (taskId: string) => void;
  onOpenSubagent: (taskId: string) => void;
  formatElapsed: (ms: number) => string;
};

function BackgroundTasks({
  tasks,
  ...actions
}: { tasks: BackgroundTaskItem[] } & BackgroundTaskActions) {
  return (
    <Popover>
      <Tooltip content="后台任务">
        <PopoverTrigger asChild>
          <Button
            aria-label={`后台任务（${tasks.length} 个运行中）`}
            className="gap-1 text-ink-3"
            data-slot="background-tasks"
            size="sm"
            variant="ghost"
          >
            <Layers className="size-4" />
            <span className="text-xs tabular-nums">{tasks.length}</span>
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" aria-label="后台任务" className="w-72" side="top">
        <BackgroundTasksList tasks={tasks} {...actions} />
      </PopoverContent>
    </Popover>
  );
}

function BackgroundTasksList({
  tasks,
  onStop,
  onOpenSubagent,
  formatElapsed,
}: { tasks: BackgroundTaskItem[] } & BackgroundTaskActions) {
  const now = useNow(1000);
  return (
    <ul className="grid grid-cols-1" data-slot="background-tasks-list">
      {tasks.map((task) => {
        const Icon = task.kind === 'bash' ? SquareTerminal : Bot;
        const label = (
          <>
            <Icon aria-hidden="true" className="size-3.5 shrink-0 text-ink-3" />
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-sm text-ink',
                task.kind === 'bash' && 'font-mono',
              )}
              title={task.label}
            >
              {task.label}
            </span>
          </>
        );
        return (
          <li className="flex h-9 items-center gap-2 rounded-chip pl-2 pr-1" key={task.id}>
            {task.kind === 'subagent' ? (
              <Tooltip content="打开子会话">
                <button
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-chip text-left hover:bg-hover"
                  onClick={() => onOpenSubagent(task.id)}
                  type="button"
                >
                  {label}
                </button>
              </Tooltip>
            ) : (
              label
            )}
            <span className="shrink-0 text-xs tabular-nums text-ink-3">
              {formatElapsed(now - task.startedAt)}
            </span>
            <Tooltip content="停止">
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`停止 ${task.label}`}
                onClick={() => onStop(task.id)}
              >
                <Square />
              </Button>
            </Tooltip>
          </li>
        );
      })}
    </ul>
  );
}

export { BackgroundTasks, type BackgroundTaskItem };
