import { CircleAlert, CircleCheck, Info, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { Toast as ToastPrimitive } from 'radix-ui';
import type { ReactNode } from 'react';
import { create } from 'zustand';
import { Button } from './button';
import { cn } from './lib/cn';

const tone = {
  error: { icon: CircleAlert, badge: 'bg-danger-tint text-danger-ink', role: 'alert' },
  warning: { icon: TriangleAlert, badge: 'bg-warning-tint text-warning-ink', role: 'status' },
  success: { icon: CircleCheck, badge: 'bg-success-tint text-success-ink', role: 'status' },
  neutral: { icon: Info, badge: 'bg-inset text-ink-2', role: 'group' },
} as const;

type ToastVariant = keyof typeof tone;

interface ToastAction {
  label: string;
  onClick: () => void;
}

function Toast({
  variant,
  title,
  description,
  onClose,
  className,
  icon,
  action,
  children,
}: {
  variant: ToastVariant;
  title: string;
  description?: string;
  onClose?: () => void;
  className?: string;
  icon?: LucideIcon;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const { badge, role } = tone[variant];
  const Icon = icon ?? tone[variant].icon;
  return (
    <div
      data-slot="toast"
      role={role}
      aria-label={variant === 'neutral' ? title : undefined}
      className={cn(
        `pointer-events-auto flex w-96 max-w-full items-start gap-2.5 rounded-card
         bg-raised py-3 pl-3 pr-2 shadow-overlay`,
        className,
      )}
    >
      <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full', badge)}>
        <Icon aria-hidden className="size-4" strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-sm font-medium leading-5 text-ink">{title}</p>
        {description && (
          <p className="mt-0.5 wrap-anywhere text-xs leading-relaxed text-ink-2">{description}</p>
        )}
        {children}
      </div>
      {action}
      {onClose && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="关闭通知"
          onClick={onClose}
          className="-mt-0.5"
        >
          <X />
        </Button>
      )}
    </div>
  );
}

interface ToastItem {
  id: string;
  open: boolean;
  variant: ToastVariant;
  title: string;
  description?: string;
  action?: ToastAction;
}

const MAX_OPEN_TOASTS = 4;
const DURATION_MS: Record<ToastItem['variant'], number> = {
  error: 8000,
  warning: 6000,
  success: 4000,
  neutral: 6000,
};

const useToastStore = create<{ items: ToastItem[] }>(() => ({ items: [] }));

/** 瞬时动作结果由任意模块直接调用；持久状态仍内联展示。 */
function showToast(toast: Omit<ToastItem, 'id' | 'open'>) {
  useToastStore.setState(({ items }) => ({
    items: [
      ...items.filter((item) => item.open),
      { id: crypto.randomUUID(), open: true, ...toast },
    ].slice(-MAX_OPEN_TOASTS),
  }));
}

function dismissToast(id: string) {
  useToastStore.setState(({ items }) => ({
    items: items.map((item) => (item.id === id ? { ...item, open: false } : item)),
  }));
}

function pruneToast(id: string) {
  useToastStore.setState(({ items }) => ({
    items: items.filter((item) => item.id !== id || item.open),
  }));
}

function toasts() {
  return useToastStore.getState().items.filter((item) => item.open);
}

function Toaster() {
  const current = useToastStore((state) => state.items);
  return (
    <ToastPrimitive.Provider>
      {current.map((toast) => (
        <ToastPrimitive.Root
          key={toast.id}
          open={toast.open}
          duration={DURATION_MS[toast.variant]}
          onOpenChange={(open) => {
            if (!open) dismissToast(toast.id);
          }}
          onAnimationEnd={() => {
            if (!toast.open) pruneToast(toast.id);
          }}
          className="max-w-full data-[state=closed]:animate-toast-out data-[state=open]:animate-toast-in motion-reduce:animate-none"
        >
          <Toast
            variant={toast.variant}
            title={toast.title}
            description={toast.description}
            action={
              toast.action ? (
                <Button
                  className="-mt-0.5 self-center"
                  onClick={() => {
                    toast.action!.onClick();
                    dismissToast(toast.id);
                  }}
                  size="xs"
                  variant="secondary"
                >
                  {toast.action.label}
                </Button>
              ) : undefined
            }
            onClose={() => dismissToast(toast.id)}
          />
        </ToastPrimitive.Root>
      ))}
      <ToastPrimitive.Viewport
        data-toast-host=""
        className="pointer-events-none absolute inset-x-0 top-0 z-toast flex flex-col items-center gap-2 px-4 pt-3"
      />
    </ToastPrimitive.Provider>
  );
}

export { dismissToast, showToast, Toast, Toaster, toasts, type ToastAction };
