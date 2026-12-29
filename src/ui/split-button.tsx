import { ChevronDown } from 'lucide-react';
import type * as React from 'react';
import { Button } from './button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './dropdown-menu';
import { cn } from './lib/cn';
import { Tooltip } from './tooltip';

function SplitButton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'inline-flex h-7 shrink-0 items-center overflow-hidden rounded-control bg-surface text-ink shadow-btn dark:bg-field',
        className,
      )}
      data-slot="split-button"
      {...props}
    />
  );
}

function SplitButtonAction({ className, ...props }: React.ComponentProps<typeof Button>) {
  const merged = cn(
    'h-full rounded-none text-ink hover:bg-hover dark:hover:bg-hover-strong active:scale-100',
    className,
  );
  if (props.size === undefined)
    return (
      <Button
        {...props}
        className={merged}
        data-slot="split-button-action"
        size="sm"
        variant="ghost"
      />
    );
  return <Button {...props} className={merged} data-slot="split-button-action" variant="ghost" />;
}

function SplitButtonMenu({
  label,
  disabled,
  children,
}: {
  label: string;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <DropdownMenu modal={false}>
      <Tooltip content={label}>
        <DropdownMenuTrigger asChild>
          <button
            aria-label={label}
            className="grid h-full w-6 place-items-center rounded-none border-l border-line text-ink-3 outline-none transition-colors duration-base hover:bg-hover hover:text-ink dark:hover:bg-hover-strong focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50 data-[state=open]:bg-selected"
            data-slot="split-button-menu"
            disabled={disabled}
            type="button"
          >
            <ChevronDown className="size-3" />
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

export { SplitButton, SplitButtonAction, SplitButtonMenu };
