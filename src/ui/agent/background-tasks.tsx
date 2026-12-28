import { Bot, Square, SquareTerminal } from 'lucide-react';
import { cn } from '../lib/cn';
import { Button } from '../button';
import { Tooltip } from '../tooltip';
import { useNow } from '../hooks/use-now';

type BackgroundTaskItem = {
  id: string;
  label: string;
} & ({ kind: 'bash' | 'subagent'; startedAt: number } | { kind: 'subagent'; statusLabel: string });

type BackgroundTaskActions = {
  onStop: (taskId: string) => void;
  onOpenSubagent: (taskId: string) => void;
  formatElapsed: (ms: number) => string;
};

function BackgroundTasks({
  tasks,
  onStop,
  onOpenSubagent,
  formatElapsed,
}: { tasks: BackgroundTaskItem[] } & BackgroundTaskActions) {
  const now = useNow(
    1000,
    tasks.some((task) => 'startedAt' in task),
  );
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
          <li
            className={cn(
              'flex h-9 min-w-0 items-center rounded-chip',
              task.kind === 'bash' && 'gap-2 pl-2 hover:bg-hover',
              'startedAt' in task && 'pr-1',
            )}
            key={task.id}
          >
            {task.kind === 'subagent' ? (
              <Button
                className="h-9 min-w-0 flex-1 shrink justify-start gap-2 px-2 text-left font-normal text-ink"
                onClick={() => onOpenSubagent(task.id)}
                title={task.label}
                variant="ghost"
              >
                {label}
                <span className="shrink-0 text-xs tabular-nums text-ink-3">
                  {'statusLabel' in task
                    ? task.statusLabel
                    : `后台 · ${formatElapsed(now - task.startedAt)}`}
                </span>
              </Button>
            ) : (
              <>
                {label}
                <span className="shrink-0 text-xs tabular-nums text-ink-3">
                  {formatElapsed(now - task.startedAt)}
                </span>
              </>
            )}
            {'startedAt' in task && (
              <Tooltip content="停止">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`停止后台任务：${task.label}`}
                  onClick={() => onStop(task.id)}
                >
                  <Square />
                </Button>
              </Tooltip>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export { BackgroundTasks, type BackgroundTaskItem };
