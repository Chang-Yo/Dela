import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, FolderOpen, Pause, Play, X } from 'lucide-react';
import { errorMessage } from '../../../core/protocol/contract';
import { Alert } from '../../../ui/alert';
import { Badge } from '../../../ui/badge';
import { Button } from '../../../ui/button';
import { EmptyState } from '../../../ui/empty-state';
import { FileIcon } from '../../../ui/file-icon';
import { cn } from '../../../ui/lib/cn';
import { formatBytes } from '../../../ui/lib/format-bytes';
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/popover';
import { ProgressBar } from '../../../ui/progress-bar';
import { showToast } from '../../../ui/toast';
import { Tooltip } from '../../../ui/tooltip';
import type { BrowserDownload } from '../contract';
import { browserClient } from './client';

const active = ({ state }: BrowserDownload) => state === 'progressing' || state === 'paused';

export function BrowserDownloads() {
  const {
    data: list = [],
    isPending,
    error,
  } = useQuery({
    queryKey: ['browser', 'downloads'],
    queryFn: () => browserClient.downloads(),
  });
  const count = list.filter(active).length;
  const label = count ? `下载内容，${count} 个进行中` : '下载内容';

  return (
    <Popover>
      <Tooltip content={label}>
        <PopoverTrigger asChild>
          <Button aria-label={label} variant="ghost" size="icon-sm" className="relative">
            <Download className={cn(count > 0 && 'text-accent-ink')} />
            {count > 0 && (
              <Badge
                aria-hidden
                variant="count"
                count={count}
                className="pointer-events-none absolute -right-1 -top-1 scale-90 bg-accent text-on-accent"
              />
            )}
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" aria-label="下载内容" className="w-88">
        <div className="flex items-center justify-between gap-2 px-2 py-2">
          <h3 className="text-sm font-medium">最近下载</h3>
          {list.length > 0 && (
            <span className="text-xs tabular-nums text-ink-3">
              {count > 0 && `${count} 个进行中 · `}共 {list.length} 项
            </span>
          )}
        </div>
        {isPending ? (
          <p className="py-6 text-center text-sm text-ink-3">正在读取下载记录…</p>
        ) : error ? (
          <Alert role="alert">{errorMessage(error)}</Alert>
        ) : list.length === 0 ? (
          <EmptyState icon={Download} title="暂无下载记录" />
        ) : (
          <ul className="max-h-80 divide-y divide-line overflow-y-auto">
            {list.map((download) => (
              <DownloadRow key={download.id} download={download} />
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

const actions = {
  pause: { label: '暂停下载', icon: Pause },
  resume: { label: '继续下载', icon: Play },
  cancel: { label: '取消下载', icon: X },
  reveal: { label: '打开所在位置', icon: FolderOpen },
};

const states = {
  progressing: { label: '下载中', actions: ['pause', 'cancel'] },
  paused: { label: '已暂停', actions: ['resume', 'cancel'] },
  completed: { label: '已完成', actions: ['reveal'] },
  cancelled: { label: '已取消', actions: [] },
  interrupted: { label: '下载失败', actions: [] },
} as const;

function DownloadRow({ download }: { download: BrowserDownload }) {
  const { id, name, received, total, state } = download;
  const { mutate } = useMutation({
    mutationFn: browserClient.downloadAction,
    onError: (cause) => showToast({ variant: 'error', title: errorMessage(cause) }),
  });
  const percent =
    active(download) && total > 0 ? Math.min(100, Math.floor((received / total) * 100)) : null;
  const size = active(download) || state === 'completed' ? (formatBytes(received) ?? '0 B') : null;

  return (
    <li className="flex items-center gap-2 px-2 py-2.5">
      <FileIcon path={name} className="size-5" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="truncate text-sm" title={name}>
          {name}
        </p>
        <p
          className={cn(
            'text-xs tabular-nums text-ink-3',
            state === 'interrupted' && 'text-danger',
          )}
        >
          {states[state].label}
          {percent !== null && ` ${percent}%`}
          {size && ` · ${size}`}
          {percent !== null && ` / ${formatBytes(total)}`}
        </p>
        {percent !== null && (
          <ProgressBar
            value={percent}
            label={name}
            tone={state === 'paused' ? 'neutral' : 'accent'}
          />
        )}
      </div>
      {states[state].actions.map((action) => {
        const { label, icon: Icon } = actions[action];
        return (
          <Tooltip key={action} content={label}>
            <Button
              aria-label={label}
              size="icon-xs"
              variant="ghost"
              onClick={() => mutate({ id, action })}
            >
              <Icon />
            </Button>
          </Tooltip>
        );
      })}
    </li>
  );
}
