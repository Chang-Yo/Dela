import { cva } from 'class-variance-authority';

export const menuRow = cva('flex items-center rounded-chip px-2 text-sm', {
  variants: {
    size: {
      sm: 'min-h-7 gap-1.5 py-0.5 wrap-anywhere',
      md: 'h-8 gap-2',
    },
  },
  defaultVariants: { size: 'sm' },
});

export const menuLabel = 'px-2 py-0.5 text-xs font-medium text-ink-3';
