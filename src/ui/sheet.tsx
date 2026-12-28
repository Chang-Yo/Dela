import { X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import type * as React from 'react';
import { Button } from './button';
import { cn } from './lib/cn';
import { overlayFade, sheetUp } from './lib/motion';

const Sheet = DialogPrimitive.Root;

function SheetContent({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
  // 不经 Portal：只盖住所在视图并在其中居中，调用方的根元素需要 relative。
  return (
    <>
      <DialogPrimitive.Overlay
        className={cn('absolute inset-0 z-scrim bg-scrim', overlayFade)}
        data-slot="sheet-overlay"
      />
      <DialogPrimitive.Content
        className={cn(
          `absolute inset-x-0 bottom-0 z-overlay mx-auto flex max-h-[calc(100%-2rem)] w-full max-w-xl
           flex-col overflow-y-auto rounded-t-window bg-surface p-5 text-ink shadow-overlay
           outline-none max-md:px-4 ${sheetUp}`,
          className,
        )}
        data-slot="sheet-content"
        {...props}
      />
    </>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn('flex items-center justify-between gap-2', className)}
      data-slot="sheet-header"
      {...props}
    />
  );
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn('text-base font-semibold', className)}
      data-slot="sheet-title"
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn('mt-1 text-xs leading-relaxed text-ink-3', className)}
      data-slot="sheet-description"
      {...props}
    />
  );
}

function SheetClose({
  'aria-label': label = '关闭',
  className,
  ...props
}: React.ComponentProps<'button'>) {
  return (
    <DialogPrimitive.Close asChild>
      <Button
        aria-label={label}
        className={className}
        data-slot="sheet-close"
        size="icon-xs"
        variant="ghost"
        {...props}
      >
        <X />
      </Button>
    </DialogPrimitive.Close>
  );
}

export { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle };
