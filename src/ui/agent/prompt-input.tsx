import type { ComponentProps, ReactNode } from 'react';
import { ArrowUp, Check, CircleAlert, Settings, Square, X } from 'lucide-react';
import { Button } from '../button';
import { Tooltip } from '../tooltip';
import { cn } from '../lib/cn';
import { menuItem, menuSurface } from '../lib/menu-styles';
import { Chip } from './chip';

const scrollRowIntoView = (node: HTMLLIElement | null) =>
  node?.scrollIntoView({ block: 'nearest' });

function PromptInput({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        '@container relative rounded-window bg-surface shadow-card transition-shadow duration-base focus-within:ring-1 focus-within:ring-line-strong dark:bg-field',
        className,
      )}
      data-slot="prompt-input"
      {...props}
    />
  );
}

function PromptInputAttachments({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn('grid gap-1.5 px-3 pt-3', className)}
      data-slot="prompt-input-attachments"
      {...props}
    />
  );
}

function PromptInputChip({
  icon,
  label,
  detail,
  onRemove,
  removeLabel,
  className,
  ...props
}: Omit<ComponentProps<typeof Chip>, 'children'> & {
  icon: ReactNode;
  label: string;
  detail?: string;
  onRemove: () => void;
  removeLabel: string;
}) {
  return (
    <Chip
      className={cn(
        'animate-pop-in gap-1.5 pr-0.5 pl-2 [&>svg]:size-3.5 [&>svg]:shrink-0 [&>svg]:text-ink-3',
        className,
      )}
      data-slot="prompt-input-chip"
      title={label}
      {...props}
    >
      {icon}
      <span className="truncate">{label}</span>
      {detail && <span className="shrink-0 text-ink-3">{detail}</span>}
      <Button variant="ghost" size="icon-xs" aria-label={removeLabel} onClick={onRemove}>
        <X strokeWidth={2.2} />
      </Button>
    </Chip>
  );
}

function PromptInputToolbar({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'flex items-center gap-1 px-2.5 pb-2.5 pt-1 @max-[160px]:gap-0.5 @max-[160px]:px-1.5',
        className,
      )}
      data-slot="prompt-input-toolbar"
      {...props}
    />
  );
}

function PromptInputTrigger({ className, ...props }: ComponentProps<'button'>) {
  return (
    <Button
      className={cn('min-w-0 shrink gap-1 px-1.5', className)}
      data-slot="prompt-input-trigger"
      size="sm"
      variant="ghost"
      {...props}
    />
  );
}

function PromptInputSubmit({
  stoppable,
  canStop,
  sendable,
  sendTitle,
  onSend,
  onStop,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'onClick' | 'title' | 'disabled' | 'children'> & {
  stoppable: boolean;
  canStop?: boolean;
  sendable: boolean;
  sendTitle: string;
  onSend: () => void;
  onStop: () => void;
}) {
  if (stoppable)
    return (
      <Tooltip content="停止执行">
        <Button
          aria-label="停止执行"
          className={className}
          data-slot="prompt-input-submit"
          onClick={onStop}
          size="icon-sm"
          {...props}
        >
          <Square className="size-3 fill-current" />
        </Button>
      </Tooltip>
    );
  const sendButton = (
    <Button
      aria-label="发送"
      className={cn(
        !sendable &&
          'bg-fill text-ink-3 opacity-100 hover:bg-fill hover:opacity-100 dark:shadow-hairline',
        className,
      )}
      data-slot="prompt-input-submit"
      disabled={!sendable}
      onClick={onSend}
      size="icon-sm"
      {...props}
    >
      <ArrowUp strokeWidth={2.4} />
    </Button>
  );
  const submit = sendable ? (
    <Tooltip content={sendTitle}>{sendButton}</Tooltip>
  ) : (
    <Tooltip content={sendTitle}>
      <span className="inline-flex">{sendButton}</span>
    </Tooltip>
  );
  if (!canStop) return submit;
  return (
    <div className="flex items-center gap-1">
      <Tooltip content="停止执行">
        <Button aria-label="停止执行" onClick={onStop} size="icon-sm" variant="secondary">
          <Square className="size-3 fill-current" />
        </Button>
      </Tooltip>
      {submit}
    </div>
  );
}

// 浏览器按可用空间选择展开方向。把操作栏留在靠近输入框的一侧。
function alignMenuActions(menu: HTMLDivElement | null) {
  const input = menu?.parentElement;
  if (!menu || !input) return;
  const observer = new ResizeObserver(() => {
    menu.toggleAttribute(
      'data-below',
      menu.getBoundingClientRect().top >= input.getBoundingClientRect().bottom,
    );
  });
  observer.observe(input);
  observer.observe(menu);
  observer.observe(document.documentElement);
  return () => observer.disconnect();
}

function PromptInputMenu({
  status,
  actions,
  className,
  children,
  ...props
}: ComponentProps<'ul'> & { status?: string | null; actions?: ReactNode }) {
  return (
    <div
      className={cn(menuSurface, 'fixed my-2 flex w-full min-w-0 flex-col', className)}
      data-slot="prompt-input-menu"
      ref={actions ? alignMenuActions : undefined}
      onMouseDown={(event) => event.preventDefault()}
    >
      <ul
        className="-mr-1 grid min-h-0 grid-cols-1 overflow-y-auto overscroll-contain pr-1"
        role="listbox"
        {...props}
      >
        {children}
      </ul>
      {status && (
        <div className="flex min-h-7 items-center px-2 text-xs text-ink-3" role="status">
          {status}
        </div>
      )}
      {actions && (
        <div data-slot="prompt-input-menu-actions" className="shrink-0">
          {actions}
        </div>
      )}
    </div>
  );
}

function PromptInputMenuItem({
  id,
  selected,
  icon,
  onHover,
  onSelect,
  children,
  className,
  ...props
}: Omit<ComponentProps<'li'>, 'onSelect'> & {
  id: string;
  selected: boolean;
  icon: ReactNode;
  onHover: () => void;
  onSelect: () => void;
}) {
  return (
    <li
      aria-selected={selected}
      className={cn(menuItem, 'w-full text-left aria-selected:bg-hover', className)}
      data-slot="prompt-input-menu-item"
      id={id}
      onClick={onSelect}
      onMouseMove={onHover}
      ref={selected ? scrollRowIntoView : undefined}
      role="option"
      {...props}
    >
      {icon}
      {children}
    </li>
  );
}

function PromptInputNotice({
  message,
  onDismiss,
  className,
  ...props
}: ComponentProps<'div'> & {
  message: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      className={cn(
        'absolute inset-x-0 bottom-full z-10 mb-2 animate-pop-in rounded-card bg-raised',
        className,
      )}
      data-slot="prompt-input-notice"
      role="alert"
      {...props}
    >
      <div className="flex items-start gap-2 rounded-card border border-danger/20 bg-danger-tint px-3 py-1.5 text-sm leading-6 text-ink">
        <CircleAlert aria-hidden className="mt-1 size-3.5 shrink-0 text-danger" />
        <p className="min-w-0 flex-1 wrap-anywhere">{message}</p>
        {onDismiss && (
          <Button
            aria-label="关闭提示"
            className="-mr-1 text-ink-2 hover:bg-danger/15 hover:text-danger"
            onClick={onDismiss}
            size="icon-xs"
            variant="ghost"
          >
            <X strokeWidth={2.2} />
          </Button>
        )}
      </div>
    </div>
  );
}

function PromptInputOptionList({ className, ...props }: ComponentProps<'ul'>) {
  return (
    <ul className={className} data-slot="prompt-input-option-list" role="radiogroup" {...props} />
  );
}

function PromptInputOption({
  active,
  className,
  ...props
}: ComponentProps<'button'> & { active: boolean }) {
  return (
    <li role="none">
      <button
        aria-checked={active}
        className={cn(
          'flex h-8 w-full items-center gap-1 rounded-chip px-2 text-left text-sm transition-colors focus-visible:-outline-offset-2',
          active ? 'bg-hover font-medium text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink',
          className,
        )}
        data-slot="prompt-input-option"
        role="radio"
        type="button"
        {...props}
      />
    </li>
  );
}

function PromptInputOptionCheck({ className, ...props }: ComponentProps<typeof Check>) {
  return (
    <Check
      className={cn('ms-auto size-3 shrink-0 text-ink', className)}
      data-slot="prompt-input-option-check"
      strokeWidth={2.5}
      {...props}
    />
  );
}

function PromptInputSetup({
  message,
  actionLabel,
  onAction,
  className,
  ...props
}: ComponentProps<'div'> & {
  message: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div
      className={cn('grid gap-2 px-1.5 py-2', className)}
      data-slot="prompt-input-setup"
      {...props}
    >
      <p className="text-xs text-ink-3">{message}</p>
      <Button
        className="w-full justify-start [&_svg]:size-3.5"
        onClick={onAction}
        size="sm"
        variant="outline"
      >
        <Settings />
        {actionLabel}
      </Button>
    </div>
  );
}

export {
  PromptInput,
  PromptInputAttachments,
  PromptInputChip,
  PromptInputMenu,
  PromptInputMenuItem,
  PromptInputNotice,
  PromptInputOption,
  PromptInputOptionCheck,
  PromptInputOptionList,
  PromptInputSetup,
  PromptInputSubmit,
  PromptInputToolbar,
  PromptInputTrigger,
};
