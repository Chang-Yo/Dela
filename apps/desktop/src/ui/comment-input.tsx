import { Textarea } from '@kynthos/ui/Textarea';
import { useState, type ComponentProps } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@kynthos/ui/Button';
import { cn } from '@dela-internal/components/lib/cn';

// 聚焦不滚动消息视口；改评论时光标放在原文末尾。引用不变，所以只在挂载时执行。
const focusAtEnd = (field: HTMLTextAreaElement | null) => {
  if (!field) return;
  field.focus({ preventScroll: true });
  field.setSelectionRange(field.value.length, field.value.length);
};

function CommentInput({
  initial = '',
  placeholder = '添加评注…',
  onSubmit,
  onCancel,
  disabled = false,
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'onSubmit'> & {
  initial?: string;
  placeholder?: string;
  onSubmit: (comment: string) => void;
  onCancel: () => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState(initial);
  const submit = () => {
    if (!disabled) onSubmit(text.trim());
  };
  return (
    <div className={cn('relative w-full', className)} data-slot="comment-input" {...props}>
      <Textarea
        variant="ghost"
        size="sm"
        disabled={disabled}
        aria-label="评论"
        className="min-h-0 max-h-32 resize-none py-1 pl-2 pr-10 leading-5 field-sizing-content"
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
      <Button
        className="absolute right-0 bottom-0"
        disabled={disabled}
        aria-label="确认"
        onClick={submit}
        size="icon-sm"
        title="确认"
      >
        <Check strokeWidth={2.4} />
      </Button>
    </div>
  );
}

export { CommentInput };
