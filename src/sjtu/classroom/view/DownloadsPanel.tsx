// 侧栏下载任务面板：环形进度 + 名称与字节摘要；进行中可取消、完成可打开位置。
import { useState } from 'react';
import { Check, Download, FolderOpen, X } from 'lucide-react';
import { ProgressRing } from '../../../ui/progress-ring';
import { Button } from '../../../ui/button';
import { EmptyState } from '../../../ui/empty-state';
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/popover';
import { Tooltip } from '../../../ui/tooltip';
import { formatBytes } from '../../../ui/lib/format-bytes';
import type { VideoDownload } from '../contract';
import { classroomClient, useDownloads } from './use-classroom';

export function DownloadsPanel() {
  const [open, setOpen] = useState(false);
  const list = [...(useDownloads().data ?? [])].reverse();
  const activeCount = list.filter((download) => download.state === 'progressing').length;

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <Tooltip content="下载任务">
        <PopoverTrigger asChild>
          <span className="relative inline-flex">
            <Button
              aria-label={`下载任务，${activeCount} 个进行中`}
              className="hover:bg-hover-strong"
              size="icon-xs"
              variant="ghost"
            >
              <Download />
            </Button>
            {activeCount > 0 && (
              <span
                aria-hidden
                className="pointer-events-none absolute right-0.5 top-0.5 size-1.5 rounded-full bg-accent"
              />
            )}
          </span>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="w-80">
        <p className="px-2 pb-1 pt-1.5 text-xs font-medium text-ink-3">
          下载任务{activeCount > 0 ? ` · ${activeCount} 个进行中` : ''}
        </p>
        {list.length === 0 ? (
          <EmptyState description="在录像行或播放器里点下载" icon={Download} title="暂无下载任务" />
        ) : (
          <div className="flex flex-col">
            {list.map((download) => (
              <DownloadRow
                download={download}
                key={download.id}
                onCancel={() => void classroomClient.cancelDownload(download.id).catch(() => {})}
                onReveal={() => void classroomClient.revealDownload(download.id).catch(() => {})}
              />
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function ringTone(state: VideoDownload['state']) {
  if (state === 'progressing') return { tone: 'accent', label: '下载中' } as const;
  if (state === 'completed') return { tone: 'success', label: '已完成' } as const;
  if (state === 'interrupted') return { tone: 'danger', label: '已中断' } as const;
  return { tone: 'neutral', label: '已取消' } as const;
}

function DownloadRow({
  download,
  onCancel,
  onReveal,
}: {
  download: VideoDownload;
  onCancel: () => void;
  onReveal: () => void;
}) {
  const { tone, label } = ringTone(download.state);
  const progress =
    download.total > 0
      ? Math.min(1, download.received / download.total)
      : download.state === 'completed'
        ? 1
        : 0;
  const percent = Math.floor(progress * 100);
  const size = formatBytes(download.total);
  const received = formatBytes(download.received);
  const meta =
    download.state === 'progressing'
      ? [received, size && `/ ${size}`].filter(Boolean).join(' ')
      : download.state === 'completed'
        ? size
        : download.state === 'interrupted'
          ? received
          : null;

  return (
    <div className="flex items-center gap-2.5 rounded-chip px-2 py-2">
      <ProgressRing progress={progress} size={28} tone={tone}>
        {download.state === 'progressing' ? (
          <span className="text-xs">{percent}%</span>
        ) : download.state === 'completed' ? (
          <Check aria-hidden className="size-3" />
        ) : null}
      </ProgressRing>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm text-ink">{download.name}</span>
        <span className="truncate text-xs tabular-nums text-ink-3">
          {meta ? `${label} · ${meta}` : label}
        </span>
      </div>
      {download.state === 'progressing' && (
        <Tooltip content="取消">
          <Button
            aria-label="取消下载"
            className="hover:bg-hover-strong"
            onClick={onCancel}
            size="icon-xs"
            variant="ghost"
          >
            <X />
          </Button>
        </Tooltip>
      )}
      {download.state === 'completed' && (
        <Tooltip content="打开位置">
          <Button
            aria-label="打开所在位置"
            className="hover:bg-hover-strong"
            onClick={onReveal}
            size="icon-xs"
            variant="ghost"
          >
            <FolderOpen />
          </Button>
        </Tooltip>
      )}
    </div>
  );
}
