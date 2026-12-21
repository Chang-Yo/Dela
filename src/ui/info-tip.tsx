import { Info } from 'lucide-react';
import type * as React from 'react';
import { Button } from '@dela/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@dela/ui/popover';

type InfoTipProps = {
  /** 图标按钮的无障碍名称，也是不展开时唯一能读到的线索。 */
  label: string;
  children: React.ReactNode;
  side?: React.ComponentProps<typeof PopoverContent>['side'];
  align?: React.ComponentProps<typeof PopoverContent>['align'];
  className?: string;
};

function InfoTip({ label, children, side = 'top', align = 'center', className }: InfoTipProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-2xs"
          aria-label={label}
          className={className}
          data-slot="info-tip"
        >
          <Info />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align={align}
        side={side}
        className="max-w-72 p-3 text-xs leading-relaxed text-ink-2"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

export { InfoTip };
