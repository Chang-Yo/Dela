import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { Button } from '@dela-agent/ui/button';
import { cn } from '@dela-agent/ui/lib/cn';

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
        'absolute right-3 top-12 z-drawer flex h-8 origin-top-right items-center gap-1.5 rounded-full border border-dashed border-line-strong bg-surface px-3 shadow-raised transition-colors hover:bg-hover',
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

  const animation = {
    enter: 'slide-in-right 260ms var(--ease-out-strong) both',
    expand: 'panel-grow 220ms var(--ease-out-strong) both',
    collapse: 'panel-shrink 180ms var(--ease-out-strong) both',
    close: 'slide-out-right 180ms cubic-bezier(0.55, 0, 1, 0.45) both',
  };

  return (
    <>
      {(motion === 'collapse' || motion === 'expand') && pill}
      <section
        aria-label={label}
        data-slot="float-window"
        className={cn(
          '@container absolute right-3 top-12 z-drawer flex h-[min(36rem,calc(100%-4rem))] w-[min(26rem,calc(100%-1.5rem))] origin-top-right flex-col rounded-window border border-dashed border-line-strong bg-surface shadow-raised',
          motion === 'collapse' && 'pointer-events-none',
        )}
        onAnimationEnd={(event) => {
          if (event.target !== event.currentTarget) return;
          onEntered?.();
          if (motion === 'collapse') onCollapsedChange?.(true);
          if (motion === 'close') onClose();
          setMotion(null);
        }}
        style={motion ? { animation: animation[motion] } : undefined}
      >
        <header className="flex h-9 shrink-0 items-center gap-1 pl-3 pr-1.5">
          {title}
          {action}
          <div className="flex-1" />
          {collapsible && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`收起${label}`}
              onClick={() => setMotion('collapse')}
              title="收起"
            >
              <ChevronUp />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`关闭${label}`}
            onClick={() => setMotion('close')}
            title={closeTitle}
          >
            <X />
          </Button>
        </header>
        {children}
      </section>
    </>
  );
}

export { FloatWindow };
