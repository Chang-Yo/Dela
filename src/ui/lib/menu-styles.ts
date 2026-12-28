import { cva } from 'class-variance-authority';

export const menuCollisionPadding = 8;

export const menuSurface =
  'floating-panel z-overlay rounded-card bg-raised p-1 text-ink shadow-raised';

export const menuPanel = `${menuSurface} min-w-[8rem] overflow-x-hidden overflow-y-auto animate-pop-in`;

export const fieldTrigger =
  'flex h-8 w-fit min-w-0 max-w-full items-center justify-between gap-1.5 whitespace-nowrap rounded-control bg-field px-2.5 text-sm font-medium text-ink shadow-hairline outline-none transition-[background-color,box-shadow] duration-base hover:shadow-hairline-strong data-[state=open]:bg-surface dark:data-[state=open]:bg-selected focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*="size-"])]:size-3.5';

export const menuRow = cva('flex items-center rounded-chip px-2 text-sm', {
  variants: {
    size: {
      sm: 'min-h-7 gap-1.5 py-0.5 wrap-anywhere',
      md: 'h-8 gap-2',
    },
  },
  defaultVariants: { size: 'sm' },
});

const itemStates =
  "relative cursor-default select-none text-ink outline-hidden transition-colors duration-fast focus:bg-hover data-[highlighted]:bg-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-ink-3";

export const menuItem = menuRow({ className: itemStates });
export const selectItem = menuRow({ size: 'md', className: itemStates });

export const menuLabel = 'px-2 py-0.5 text-xs font-medium text-ink-3';

export const menuItemDestructive =
  'data-[variant=destructive]:text-danger data-[variant=destructive]:focus:bg-danger-tint data-[variant=destructive]:data-[highlighted]:bg-danger-tint data-[variant=destructive]:*:[svg]:!text-danger';
