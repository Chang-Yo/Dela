import type { ComponentProps, ReactNode } from 'react';
import { ArrowUp, X } from 'lucide-react';
import { Button } from '../button';
import { Tooltip } from '../tooltip';
import { cn } from '../lib/cn';

/** 用户消息的编辑态：回车提交、Esc 取消；children 放原消息的图片。 */
function UserMessageEditor({
  value,
  onChange,
  onSubmit,
  onCancel,
  submitDisabled,
  children,
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'onChange' | 'onSubmit'> & {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  submitDisabled: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn('mb-5 flex flex-col items-end', className)}
      data-slot="user-message-editor"
      {...props}
    >
      <textarea
        aria-label="编辑消息"
        autoFocus
        className="max-h-64 w-message resize-none rounded-card bg-surface px-3.5 py-2 text-sm leading-relaxed text-ink shadow-card ring-1 ring-line-strong outline-none transition-shadow duration-base field-sizing-content focus-visible:shadow-focus focus-visible:ring-0 dark:bg-field"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            if (!submitDisabled) onSubmit();
          }
          if (event.key === 'Escape') onCancel();
        }}
        rows={2}
        value={value}
      />
      <div className="mt-1.5 flex items-center gap-1">
        <Tooltip content="取消">
          <Button variant="ghost" size="icon-sm" aria-label="取消编辑" onClick={onCancel}>
            <X />
          </Button>
        </Tooltip>
        <Tooltip content="重新发送">
          <Button aria-label="重新发送" disabled={submitDisabled} onClick={onSubmit} size="icon-sm">
            <ArrowUp />
          </Button>
        </Tooltip>
      </div>
      {children}
    </div>
  );
}

export { UserMessageEditor };
