import { useState, type ComponentProps } from 'react';
import { Check } from 'lucide-react';
import { Button } from '../button';
import { Tooltip } from '../tooltip';
import { cn } from '../lib/cn';

// 聚焦不滚动消息视口；改评论时光标放在原文末尾。引用不变，所以只在挂载时执行。
const focusAtEnd = (field: HTMLTextAreaElement | null) => {
  if (!field) return;
  field.focus({ preventScroll: true });
  field.setSelectionRange(field.value.length, field.value.length);
};

function CommentInput({
  initial = '',
  placeholder = '添加评注…',
  submitLabel = '确认',
  onSubmit,
  onCancel,
  disabled = false,
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'onSubmit'> & {
  initial?: string;
  placeholder?: string;
  submitLabel?: string;
  onSubmit: (comment: string) => void;
  onCancel: () => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState(initial);
  const submit = () => {
    if (!disabled) onSubmit(text.trim());
  };
  return (
    <div
      className={cn(
        'relative w-full rounded-control transition-shadow duration-base focus-within:shadow-focus',
        className,
      )}
      data-slot="comment-input"
      {...props}
    >
      <textarea
        disabled={disabled}
        aria-label="评论"
        className="block max-h-32 w-full resize-none bg-transparent py-1 pl-2 pr-10 text-sm leading-5 text-ink outline-none field-sizing-content placeholder:text-ink-3"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            submit();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
        }}
        placeholder={placeholder}
        ref={focusAtEnd}
        rows={1}
        value={text}
      />
      <Tooltip content={submitLabel}>
        <Button
          className="absolute right-0 bottom-0"
          disabled={disabled}
          aria-label={submitLabel}
          onClick={submit}
          size="icon-sm"
        >
          <Check strokeWidth={2.4} />
        </Button>
      </Tooltip>
    </div>
  );
}

export { CommentInput };
