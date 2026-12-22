import { ProgressBar } from '@kynthos/ui/ProgressBar';
import type * as React from 'react';
import { cn } from '@dela-internal/components/lib/cn';
import { formatBytes } from './lib/format-bytes';

/** 百分比向下取整，未完成不显示 100%；尺寸列定最小宽，数字增长时不抖动。 */
function DownloadProgress({
  barClassName,
  className,
  label,
  received,
  total,
  ...props
}: React.ComponentProps<'div'> & {
  barClassName?: string;
  label: string;
  received: number;
  total: number | null;
}) {
  const percent = total ? Math.floor((received / total) * 100) : 0;
  return (
    <div
      className={cn('flex items-center gap-2 text-xs tabular-nums text-ink-3', className)}
      data-slot="download-progress"
      {...props}
    >
      <span className="min-w-28 shrink-0 whitespace-nowrap">
        {formatBytes(received) ?? '0 B'} / {total === null ? '—' : (formatBytes(total) ?? '—')}
      </span>
      <ProgressBar label={label} hideLabel value={percent} className={barClassName} />
      <span aria-hidden="true" className="w-10 shrink-0 text-right">
        {percent}%
      </span>
    </div>
  );
}

export { DownloadProgress };
