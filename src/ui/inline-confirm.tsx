import { useEffect, useEffectEvent, type ComponentProps, type ReactNode } from 'react';
import { Button } from './button';
import { useDismissOnOutsidePointer } from './hooks/use-dismiss-on-outside-pointer';
import { cn } from './lib/cn';
import { Spinner } from './spinner';

const DEFAULT_TIMEOUT_MS = 4000;

function InlineConfirm({
  confirmLabel,
  cancelLabel = '取消',
  onConfirm,
  onCancel,
  busy = false,
  destructive = true,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  size = 'sm',
  className,
  ...props
}: Omit<ComponentProps<'span'>, 'children'> & {
  confirmLabel: ReactNode;
  cancelLabel?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  destructive?: boolean;
  timeoutMs?: number | null;
  size?: 'xs' | 'sm';
}) {
  useDismissOnOutsidePointer(!busy, '[data-slot="inline-confirm"]', onCancel, { escape: true });
  const cancel = useEffectEvent(onCancel);

  useEffect(() => {
    if (timeoutMs === null || busy) return;
    const timer = window.setTimeout(() => cancel(), timeoutMs);
    return () => window.clearTimeout(timer);
  }, [timeoutMs, busy]);

  return (
    <span
      className={cn('inline-flex shrink-0 items-center gap-1', className)}
      data-slot="inline-confirm"
      {...props}
    >
      <Button
        autoFocus
        disabled={busy}
        onClick={onConfirm}
        size={size}
        variant={destructive ? 'destructive' : 'default'}
      >
        {busy && <Spinner size="xs" />}
        {confirmLabel}
      </Button>
      <Button disabled={busy} onClick={onCancel} size={size} variant="ghost">
        {cancelLabel}
      </Button>
    </span>
  );
}

export { InlineConfirm };
