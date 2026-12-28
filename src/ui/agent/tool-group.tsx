import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Shimmer } from '../shimmer';
import { TraceDisclosure, type TraceTone } from './trace';

/** 同一组始终保留一个折叠按钮，进度变化只替换摘要。 */
function ToolGroup({
  icon,
  running,
  summary,
  meta,
  tone,
  children,
  className,
  ...props
}: ComponentProps<'div'> & {
  icon: ReactNode;
  running: boolean;
  summary: string;
  meta?: ReactNode;
  tone?: TraceTone;
}) {
  return (
    <div className={cn('my-1', className)} data-slot="tool-group" {...props}>
      <TraceDisclosure
        icon={icon}
        head={
          <span aria-live="polite" className="min-w-0 truncate">
            {running ? <Shimmer className="inline">{summary}</Shimmer> : summary}
          </span>
        }
        meta={meta}
        tone={tone}
      >
        {children}
      </TraceDisclosure>
    </div>
  );
}

export { ToolGroup };
