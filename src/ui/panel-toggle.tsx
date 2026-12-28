import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type * as React from 'react';
import { Button } from './button';
import { Tooltip } from './tooltip';

function PanelToggle({
  collapsed,
  onToggle,
  label,
  controlsId,
  className,
  ...props
}: Omit<React.ComponentProps<'button'>, 'onClick'> & {
  collapsed: boolean;
  onToggle: () => void;
  label: string;
  controlsId?: string;
}) {
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  const labelText = collapsed ? `展开${label}` : `收起${label}`;
  return (
    <Tooltip content={labelText}>
      <Button
        aria-controls={controlsId}
        aria-expanded={!collapsed}
        aria-label={labelText}
        className={className}
        data-slot="panel-toggle"
        onClick={onToggle}
        size="icon-sm"
        variant="ghost"
        {...props}
      >
        <Icon className="size-4" strokeWidth={1.8} />
      </Button>
    </Tooltip>
  );
}

export { PanelToggle };
