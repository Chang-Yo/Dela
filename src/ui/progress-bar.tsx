import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from './lib/cn';

const trackVariants = cva('overflow-hidden rounded-full bg-line', {
  variants: {
    size: {
      xs: 'h-1',
      sm: 'h-1.5',
    },
  },
  defaultVariants: { size: 'xs' },
});

const fillColors = {
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  neutral: 'bg-ink-2',
} as const;

function ProgressBar({
  value,
  tone = 'neutral',
  size = 'xs',
  label,
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> &
  VariantProps<typeof trackVariants> & {
    value: number;
    tone?: keyof typeof fillColors;
    label: string;
  }) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div
      aria-label={label}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={Math.round(clamped)}
      className={cn(trackVariants({ size }), className)}
      data-slot="progress-bar"
      role="progressbar"
      {...props}
    >
      <div
        className={cn(
          'h-full rounded-full transition-[width] duration-slower ease-out-strong',
          fillColors[tone],
        )}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export { ProgressBar };
