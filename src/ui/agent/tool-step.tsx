import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Shimmer } from '../shimmer';
import { TraceDisclosure, type TraceTone } from './trace';

type ToolStepStatus = 'running' | 'done' | 'error' | 'interrupted';

const statusTone: Record<ToolStepStatus, TraceTone> = {
  running: 'accent',
  done: 'neutral',
  error: 'danger',
  interrupted: 'neutral',
};

type ToolStepProps = Omit<ComponentProps<'div'>, 'children'> & {
  status: ToolStepStatus;
  tone?: TraceTone;
  icon: ReactNode;
  /** 动词短语，已按状态选好进行时或完成时。 */
  label: string;
  target?: { text: string; title?: string; mono?: boolean; icon?: ReactNode };
  /** 行尾的一句结果：数量、行号、退出码、增删行数、用时等，由调用方按工具给出。 */
  meta?: ReactNode;
  /** 突出可展开的标题，常显箭头，展开内容与标题行左对齐。 */
  variant?: ComponentProps<typeof TraceDisclosure>['variant'];
  action?: ReactNode;
  /** 展开后的输入输出；不给时整行不可展开。 */
  children?: ReactNode;
};

function ToolStep({ status, label, target, tone = statusTone[status], ...props }: ToolStepProps) {
  return (
    <TraceDisclosure
      data-slot="tool-step"
      data-status={status}
      head={
        <>
          <span className="shrink-0">
            {status === 'running' ? <Shimmer>{label}</Shimmer> : label}
          </span>
          {target?.text && (
            <span
              className={cn(
                'inline-flex min-w-0 items-center gap-1',
                target.mono && 'font-mono text-xs',
              )}
              title={target.title}
            >
              {target.icon}
              <span className="truncate">{target.text}</span>
            </span>
          )}
        </>
      }
      tone={tone}
      {...props}
    />
  );
}

export { ToolStep, type ToolStepProps, type ToolStepStatus };
