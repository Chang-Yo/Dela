import { useMutation } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { NoticeKind } from '../../../app/module';
import { Switch } from '../../../ui/switch';
import { ErrorText } from '../../../ui/error-text';
import { cn } from '../../../ui/lib/cn';
import { useNotificationSourceFilter } from './source-filter';
import { errorMessage } from '../../../core/protocol/contract';
import { notificationsClient, useNotificationState } from './use-notifications';

export function NotificationSourceSwitches({
  description,
  kinds,
}: {
  description?: ReactNode;
  kinds: Record<string, NoticeKind>;
}) {
  const state = useNotificationState();
  const save = useMutation({
    mutationFn: (input: { source: string; enabled: boolean }) =>
      notificationsClient.setSourceEnabled(input),
    onSuccess: (_, { source, enabled }) => {
      const filter = useNotificationSourceFilter.getState();
      if (!enabled && filter.selected === source) filter.select('all');
    },
  });
  const error = save.error ?? state.error;
  return (
    <div>
      {description && <p className="mb-2 text-xs leading-relaxed text-ink-3">{description}</p>}
      {Object.entries(kinds).map(([id, { label, icon: Icon }]) => {
        const enabled = state.data?.sourceEnabled[id];
        return (
          <label
            key={id}
            className="flex items-center gap-2.5 border-b border-line py-2.5 last:border-0"
            data-setting-id={'notice-source-' + id}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0 text-ink-3" />
            <span
              className={cn(
                'grow text-sm transition-colors duration-base',
                enabled === false && 'text-ink-3',
              )}
            >
              {label}
            </span>
            <Switch
              aria-label={label}
              checked={enabled ?? false}
              disabled={enabled === undefined || save.isPending}
              onCheckedChange={(next) => save.mutate({ source: id, enabled: next })}
            />
          </label>
        );
      })}
      {error && (
        <ErrorText className="mt-2" size="sm">
          {errorMessage(error)}
        </ErrorText>
      )}
    </div>
  );
}
