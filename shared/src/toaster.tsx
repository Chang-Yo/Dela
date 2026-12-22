import { Toast, ToastProvider, ToastViewport } from '@kynthos/ui/Toast';
import { create } from 'zustand';
import { cn } from './lib/cn';

type ToastVariant = 'success' | 'error' | 'warning' | 'neutral';
const tone = {
  success: 'success',
  error: 'danger',
  warning: 'neutral',
  neutral: 'neutral',
} as const;

interface ToastItem {
  id: string;
  open: boolean;
  variant: ToastVariant;
  title: string;
  description?: string;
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

function toasts() {
  return useToastStore.getState().items.filter((item) => item.open);
}

function Toaster() {
  const current = useToastStore((state) => state.items);
  return (
    <ToastProvider label="通知">
      {current.map((toast) => (
        <Toast
          key={toast.id}
          open={toast.open}
          duration={DURATION_MS[toast.variant]}
          onOpenChange={(open) => {
            if (!open) dismissToast(toast.id);
          }}
          tone={tone[toast.variant]}
          title={toast.title}
          description={toast.description}
          closeLabel="关闭通知"
          className={cn(
            'data-[state=closed]:animate-toast-out data-[state=open]:animate-toast-in motion-reduce:animate-none',
            toast.variant === 'warning' &&
              '[&_[data-slot=toast-icon]]:bg-warning-tint [&_[data-slot=toast-icon]]:text-warning',
          )}
        />
      ))}
      <ToastViewport data-toast-host="" label="通知 ({hotkey})" />
    </ToastProvider>
  );
}

export { dismissToast, showToast, Toaster, toasts };
