import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { Button } from '../button';
import { Tooltip } from '../tooltip';
import { cn } from '../lib/cn';

type Motion = 'enter' | 'expand' | 'collapse' | 'close' | null;

function FloatWindow({
  label,
  title,
  action,
  collapsed = false,
  onCollapsedChange,
  onClose,
  closeTitle = '关闭',
  entered,
  onEntered,
  children,
}: {
  label: string;
  title: ReactNode;
  action?: ReactNode;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  onClose: () => void;
  closeTitle?: string;
  entered?: boolean;
  onEntered?: () => void;
  children: ReactNode;
}) {
  const [motion, setMotion] = useState<Motion>(() => (entered ? null : 'enter'));
  const collapsible = onCollapsedChange !== undefined;

  const pill = (
    <button
      data-slot="float-window-pill"
      aria-hidden={!collapsed || undefined}
      aria-label={`展开${label}`}
      className={cn(
        'absolute right-3 top-12 z-drawer flex h-8 origin-top-right items-center gap-1.5 rounded-full bg-raised px-3 shadow-raised transition-colors duration-base hover:bg-hover',
        motion === 'collapse' && 'animate-pill-in',
        motion === 'expand' && 'pointer-events-none animate-pill-out',
      )}
      onClick={() => {
        setMotion('expand');
        onCollapsedChange?.(false);
      }}
      tabIndex={collapsed ? undefined : -1}
      type="button"
    >
      {title}
      <ChevronDown className="size-3.5 text-ink-3" />
    </button>
  );

  if (collapsed && motion !== 'collapse') return pill;

  const motionClass: Record<Exclude<Motion, null>, string> = {
    enter: 'animate-slide-in-right',
    expand: 'animate-panel-grow',
    collapse: 'animate-panel-shrink pointer-events-none',
    close: 'animate-slide-out-right',
  };

  return (
    <>
      {(motion === 'collapse' || motion === 'expand') && pill}
      <section
        aria-label={label}
        data-slot="float-window"
        className={cn(
          '@container absolute right-3 top-12 z-drawer flex h-[min(36rem,calc(100%-4rem))] w-[min(26rem,calc(100%-1.5rem))] origin-top-right flex-col rounded-window bg-raised shadow-raised',
          motion && motionClass[motion],
        )}
        onAnimationEnd={(event) => {
          if (event.target !== event.currentTarget) return;
          if (motion === 'enter') onEntered?.();
          if (motion === 'collapse') onCollapsedChange?.(true);
          if (motion === 'close') onClose();
          setMotion(null);
        }}
      >
        <header className="flex h-9 shrink-0 items-center gap-1 pl-3 pr-1.5">
          {title}
          {action}
          <div className="flex-1" />
          {collapsible && (
            <Tooltip content="收起">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`收起${label}`}
                onClick={() => setMotion('collapse')}
              >
                <ChevronUp />
              </Button>
            </Tooltip>
          )}
          <Tooltip content={closeTitle}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`关闭${label}`}
              onClick={() => setMotion('close')}
            >
              <X />
            </Button>
          </Tooltip>
        </header>
        {children}
      </section>
    </>
  );
}

export { FloatWindow };
