import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from './lib/cn';

const dotVariants = cva('inline-block shrink-0 rounded-full', {
  variants: {
    size: {
      xs: 'size-1.5',
      sm: 'size-2',
    },
    tone: {
      accent: 'bg-accent',
      success: 'bg-success',
      warning: 'bg-warning',
      danger: 'bg-danger',
      neutral: 'bg-ink-3',
    },
    pulse: {
      true: 'animate-pulse motion-reduce:animate-none',
      false: '',
    },
  },
  defaultVariants: {
    size: 'xs',
    tone: 'neutral',
    pulse: false,
  },
});

function StatusDot({
  className,
  size,
  tone,
  pulse,
  label,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof dotVariants> & { label?: string }) {
  return (
    <span
      aria-hidden={label ? undefined : true}
      aria-label={label}
      className={cn(dotVariants({ size, tone, pulse }), className)}
      data-slot="status-dot"
      role={label ? 'img' : undefined}
      {...props}
    />
  );
}

export { StatusDot };
