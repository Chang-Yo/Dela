import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from './lib/cn';

const inputVariants = cva(
  'file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-ink placeholder:text-ink-3 selection:bg-accent-tint flex w-full min-w-0 rounded-control bg-transparent text-ink transition-[background-color,box-shadow] duration-base outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:shadow-invalid',
  {
    variants: {
      variant: {
        default:
          'bg-field shadow-hairline hover:shadow-hairline-strong focus-visible:bg-surface focus-visible:shadow-focus dark:focus-visible:bg-field',
        ghost: '',
      },
      size: {
        sm: 'h-7 px-2 py-0.5 text-xs',
        md: 'h-8 px-2.5 py-1 text-sm',
        lg: 'h-10 rounded-card px-3 py-1 text-sm',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'md',
    },
  },
);

function Input({
  className,
  type,
  variant,
  size,
  ...props
}: Omit<React.ComponentProps<'input'>, 'size'> & VariantProps<typeof inputVariants>) {
  return (
    <input
      className={cn(inputVariants({ variant, size }), className)}
      data-slot="input"
      type={type}
      {...props}
    />
  );
}

export { Input };
