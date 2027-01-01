import type { ReactNode } from 'react';
import { cn } from '../../../ui/lib/cn';

type StepGuideItem = {
  title: string;
  content: ReactNode;
};

export function StepGuide({
  steps,
  variant = 'form',
}: {
  steps: StepGuideItem[];
  variant?: 'form' | 'summary';
}) {
  const summary = variant === 'summary';
  return (
    <ol className="grid">
      {steps.map((step, index) => (
        <li className="grid grid-cols-[auto_1fr] gap-x-3" key={step.title}>
          <div className="flex flex-col items-center">
            <span
              className={cn(
                'grid size-6 shrink-0 place-items-center rounded-full font-medium',
                summary
                  ? 'bg-accent-ink text-sm text-on-accent'
                  : 'border border-line bg-inset text-xs text-ink-3',
              )}
            >
              {index + 1}
            </span>
            {index < steps.length - 1 && <span className="my-1.5 w-px flex-1 bg-line" />}
          </div>
          <div
            className={cn(
              'grid content-start',
              summary ? 'gap-1.5 text-sm text-ink-2' : 'gap-3',
              index < steps.length - 1 && (summary ? 'pb-3 @3xl:pb-5' : 'pb-9'),
            )}
          >
            <h3
              className={cn(
                'leading-6 text-ink',
                summary ? 'text-base font-semibold @2xl:text-lg' : 'text-sm font-medium',
              )}
            >
              {step.title}
            </h3>
            {step.content}
          </div>
        </li>
      ))}
    </ol>
  );
}
