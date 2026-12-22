import { useState, type ComponentType, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { errorMessage } from '@dela-agent/platform/contract';
import { Button } from '@kynthos/ui/Button';
import { AlertDialog } from '@kynthos/ui/AlertDialog';

import { cn } from '@dela-internal/components/lib/cn';
import { showToast } from '@dela-internal/components/toaster';

export function CredentialRow({
  children,
  connected,
  icon: Icon,
  name,
  settingId,
  status,
}: {
  children: ReactNode;
  connected: boolean;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  name: string;
  settingId: string;
  status: string;
}) {
  return (
    <li
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b py-3.5 last:border-0"
      data-setting-id={settingId}
    >
      <div className="flex w-44 min-w-0 grow items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-card bg-fill">
          <Icon className="size-4 text-ink-3" strokeWidth={1.8} />
        </span>
        <div className="grid min-w-0 gap-0.5">
          <strong className="text-sm">{name}</strong>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-ink-3" title={status}>
            <span
              aria-hidden="true"
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                connected ? 'bg-success' : 'bg-ink-3',
              )}
            />
            <span className="truncate">{status}</span>
          </span>
        </div>
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{children}</div>
    </li>
  );
}

export function DisconnectButton({
  label = '断开连接',
  title,
  description,
  disabled,
  onDisconnect,
}: {
  label?: string;
  title: string;
  description: string;
  disabled?: boolean;
  onDisconnect: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const disconnect = useMutation({
    mutationFn: onDisconnect,
    onError: (cause) =>
      showToast({ variant: 'error', title: `${label}失败`, description: errorMessage(cause) }),
    onSettled: () => setOpen(false),
  });

  return (
    <>
      <Button disabled={disabled} onClick={() => setOpen(true)} size="sm" variant="ghost">
        {label}
      </Button>
      <AlertDialog
        cancelLabel="取消"
        isActionLoading={disconnect.isPending}
        actionLabel={disconnect.isPending ? '处理中…' : label}
        description={description}

        onAction={() => disconnect.mutate()}
        onOpenChange={(next) => {
          if (!disconnect.isPending) setOpen(next);
        }}
        open={open}
        title={title}
      />
    </>
  );
}
