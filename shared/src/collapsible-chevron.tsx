import { ChevronRight } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from './lib/cn';

function CollapsibleChevron({
  open,
  className,
  ...props
}: ComponentProps<typeof ChevronRight> & { open: boolean }) {
  return (
    <ChevronRight
      aria-hidden="true"
      className={cn(
        'size-3 shrink-0 transition-transform duration-base motion-reduce:transition-none',
        open && 'rotate-90',
        className,
      )}
      data-slot="collapsible-chevron"
      {...props}
    />
  );
}

export { CollapsibleChevron };
