import type { ComponentProps } from 'react';
import { cn } from '@dela-internal/components/lib/cn';
import { Token } from '@kynthos/ui/Token';

function MessageChips({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn('mt-1.5 flex max-w-message flex-wrap justify-end gap-1.5', className)}
      data-slot="message-chips"
      {...props}
    />
  );
}

function MessageChip({
  children,
  ...props
}: Pick<ComponentProps<typeof Token>, 'icon' | 'onClick' | 'title' | 'className'> & {
  children: string;
}) {
  return <Token label={children} data-slot="message-chip" {...props} />;
}

export { MessageChip, MessageChips };
