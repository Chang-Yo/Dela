import { cva, type VariantProps } from 'class-variance-authority';
import { X, type LucideIcon } from 'lucide-react';
import type * as React from 'react';
import { Button } from './button';
import { cn } from './lib/cn';

const alertVariants = cva('flex items-start gap-2 text-xs', {
  variants: {
    tone: {
      danger: 'bg-danger-tint text-ink',
      warning: 'bg-warning-tint text-ink',
      success: 'bg-success-tint text-ink',
      accent: 'bg-accent-tint text-ink',
      neutral: 'bg-inset text-ink-2',
    },
    variant: {
      card: 'rounded-card px-3 py-2',
      strip: 'border-b border-line px-3 py-2',
      floating: 'floating-panel rounded-card px-3 py-2 shadow-raised',
    },
  },
  defaultVariants: { tone: 'danger', variant: 'card' },
});

const iconColors = {
  danger: 'text-danger-ink',
  warning: 'text-warning-ink',
  success: 'text-success-ink',
  accent: 'text-accent-ink',
  neutral: 'text-ink-3',
} as const;

function Alert({
  className,
  tone,
  variant,
  icon: Icon,
  action,
  onDismiss,
  children,
  ...props
}: React.ComponentProps<'div'> &
  VariantProps<typeof alertVariants> & {
    icon?: LucideIcon | false;
    action?: React.ReactNode;
    onDismiss?: () => void;
  }) {
  const resolvedTone = tone ?? 'danger';
  return (
    <div
      className={cn(alertVariants({ tone: resolvedTone, variant }), className)}
      data-slot="alert"
      data-tone={resolvedTone}
      {...props}
    >
      {Icon && (
        <Icon
          aria-hidden="true"
          className={cn('mt-0.5 size-3.5 shrink-0', iconColors[resolvedTone])}
        />
      )}
      <div className="min-w-0 flex-1 wrap-anywhere">{children}</div>
      {action && <div className="flex shrink-0 items-center gap-1.5">{action}</div>}
      {onDismiss && (
        <Button
          aria-label="关闭提示"
          className="-my-1 -mr-1.5"
          onClick={onDismiss}
          size="icon-xs"
          variant="ghost"
        >
          <X />
        </Button>
      )}
    </div>
  );
}

export { Alert };
