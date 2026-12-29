import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

type DiffCounts = { added: number; deleted: number };

function DiffStat({
  counts,
  hideZero = false,
  neutral = false,
  className,
  ...props
}: ComponentProps<'span'> & { counts: DiffCounts; hideZero?: boolean; neutral?: boolean }) {
  return (
    <span
      className={cn('flex gap-1.5 font-mono text-xs tabular-nums', className)}
      data-slot="diff-stat"
      {...props}
    >
      {(!hideZero || counts.added > 0) && (
        <span className={neutral ? undefined : 'text-success'}>+{counts.added}</span>
      )}
      {(!hideZero || counts.deleted > 0) && (
        <span className={neutral ? undefined : 'text-danger'}>-{counts.deleted}</span>
      )}
    </span>
  );
}

export { DiffStat, type DiffCounts };
