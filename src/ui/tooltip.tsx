import { Tooltip as TooltipPrimitive } from 'radix-ui';
import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';
import { Kbd } from './kbd';
import { cn } from './lib/cn';
import { menuCollisionPadding } from './lib/menu-styles';

const TooltipProviderPresent = createContext(false);

function TooltipProvider({
  delayDuration = 350,
  skipDelayDuration = 200,
  children,
  ...props
}: ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipProviderPresent value={true}>
      <TooltipPrimitive.Provider
        data-slot="tooltip-provider"
        delayDuration={delayDuration}
        skipDelayDuration={skipDelayDuration}
        {...props}
      >
        {children}
      </TooltipPrimitive.Provider>
    </TooltipProviderPresent>
  );
}

type TooltipProps = ComponentProps<typeof TooltipPrimitive.Root> & {
  content?: ReactNode;
  shortcut?: string[];
  side?: ComponentProps<typeof TooltipPrimitive.Content>['side'];
  align?: ComponentProps<typeof TooltipPrimitive.Content>['align'];
  sideOffset?: number;
  contentClassName?: string;
};

function Tooltip({
  content,
  shortcut,
  side,
  align,
  sideOffset,
  contentClassName,
  children,
  ...props
}: TooltipProps) {
  const hasProvider = useContext(TooltipProviderPresent);
  const shorthand = content !== undefined;

  if (shorthand && (content === null || content === false || content === '')) {
    return children;
  }

  const root = shorthand ? (
    <TooltipPrimitive.Root data-slot="tooltip" {...props}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipContent
        align={align}
        className={contentClassName}
        side={side}
        sideOffset={sideOffset}
      >
        {shortcut?.length ? (
          <span className="inline-flex items-center gap-1.5">
            <span>{content}</span>
            <span className="inline-flex items-center gap-0.5">
              {shortcut.map((key) => (
                <Kbd className="border-tooltip-fg/25 bg-tooltip-fg/10 text-tooltip-fg" key={key}>
                  {key}
                </Kbd>
              ))}
            </span>
          </span>
        ) : (
          content
        )}
      </TooltipContent>
    </TooltipPrimitive.Root>
  ) : (
    <TooltipPrimitive.Root data-slot="tooltip" {...props}>
      {children}
    </TooltipPrimitive.Root>
  );

  return hasProvider ? root : <TooltipProvider>{root}</TooltipProvider>;
}

function TooltipTrigger({ ...props }: ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent({
  className,
  collisionPadding = menuCollisionPadding,
  sideOffset = 4,
  children,
  ...props
}: ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        className={cn(
          'z-overlay w-fit max-w-80 origin-(--radix-tooltip-content-transform-origin) rounded-control bg-tooltip-bg px-2 py-1 text-xs font-medium text-tooltip-fg shadow-tooltip animate-pop-in',
          className,
        )}
        collisionPadding={collisionPadding}
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
