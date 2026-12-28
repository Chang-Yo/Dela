import { cva, type VariantProps } from 'class-variance-authority';
import { CheckIcon, ChevronDownIcon } from 'lucide-react';
import { Select as SelectPrimitive } from 'radix-ui';
import type * as React from 'react';
import { cn } from './lib/cn';
import { fieldTrigger, menuCollisionPadding, menuPanel, selectItem } from './lib/menu-styles';

function Select({ ...props }: React.ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />;
}

function SelectValue({ ...props }: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

const triggerVariants = cva(
  `${fieldTrigger} data-[placeholder]:text-ink-3 *:data-[slot=select-value]:truncate`,
  {
    variants: {
      size: {
        sm: 'h-7 px-2 text-xs',
        md: 'h-8 px-2.5 text-sm',
        lg: 'h-10 rounded-card px-3 text-sm',
      },
    },
    defaultVariants: { size: 'md' },
  },
);

function SelectTrigger({
  className,
  children,
  size,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & VariantProps<typeof triggerVariants>) {
  return (
    <SelectPrimitive.Trigger
      className={cn(triggerVariants({ size }), className)}
      data-slot="select-trigger"
      {...props}
    >
      {children}
      <ChevronDownIcon className="size-3.5 text-ink-3" />
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  collisionPadding = menuCollisionPadding,
  position = 'popper',
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        className={cn(
          menuPanel,
          'relative min-w-(--radix-select-trigger-width) max-h-(--radix-select-content-available-height) max-w-(--radix-select-content-available-width) origin-(--radix-select-content-transform-origin)',
          className,
        )}
        collisionPadding={collisionPadding}
        data-slot="select-content"
        position={position}
        sideOffset={4}
        {...props}
      >
        <SelectPrimitive.Viewport>{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      className={cn(
        // Radix 会丢弃 ItemText 上的 className，截断与指示器避让只能挂在条目上选中末位的 ItemText span。
        selectItem,
        'w-full [&>*:last-child]:truncate [&>*:last-child]:pe-6',
        className,
      )}
      data-slot="select-item"
      {...props}
    >
      <span className="pointer-events-none absolute right-2 flex size-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-3.5 text-ink" strokeWidth={2.5} />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

export { Select, SelectContent, SelectItem, SelectTrigger, SelectValue };
