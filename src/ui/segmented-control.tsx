import { cva, type VariantProps } from 'class-variance-authority';
import type { LucideIcon } from 'lucide-react';
import { Fragment, type ComponentProps } from 'react';
import { cn } from './lib/cn';
import { Tooltip } from './tooltip';

const controlVariants = cva('relative inline-grid select-none rounded-card bg-inset p-0.5', {
  variants: {
    size: {
      sm: 'h-7',
      md: 'h-8',
    },
  },
  defaultVariants: { size: 'sm' },
});

function SegmentedControl<T extends string>({
  options,
  labels,
  icons,
  iconOnly,
  value,
  onValueChange,
  size,
  disabled,
  className,
  'aria-label': label,
  ...props
}: Omit<ComponentProps<'div'>, 'onChange'> &
  VariantProps<typeof controlVariants> & {
    options: readonly T[];
    labels?: Readonly<Record<T, string>>;
    icons?: Readonly<Partial<Record<T, LucideIcon>>>;
    iconOnly?: boolean;
    value: T | null;
    onValueChange: (value: T) => void;
    disabled?: boolean;
    'aria-label'?: string;
  }) {
  const index = value === null ? -1 : options.indexOf(value);
  const moveSelection = (current: number, delta: -1 | 1) => {
    const next = (current + delta + options.length) % options.length;
    onValueChange(options[next]!);
  };
  return (
    <div
      className={cn(controlVariants({ size }), disabled && 'opacity-50', className)}
      data-slot="segmented-control"
      style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}
      role="group"
      aria-label={label}
      {...props}
    >
      <span
        aria-hidden
        className={cn(
          'absolute inset-y-0.5 rounded-control bg-surface shadow-hairline transition-transform duration-slow ease-out-strong dark:bg-selected',
          index === -1 && 'hidden',
        )}
        style={{
          width: `calc((100% - 0.25rem) / ${options.length})`,
          left: '0.125rem',
          transform: `translateX(${index * 100}%)`,
        }}
      />
      {options.map((opt, optIndex) => {
        const Icon: LucideIcon | undefined = icons?.[opt];
        const text = labels?.[opt] ?? opt;
        const hideText = iconOnly && !!Icon;
        const button = (
          <button
            aria-label={hideText ? text : undefined}
            aria-pressed={opt === value}
            disabled={disabled}
            onClick={() => onValueChange(opt)}
            onKeyDown={(event) => {
              if (disabled) return;
              if (event.key === 'ArrowLeft') {
                event.preventDefault();
                moveSelection(optIndex, -1);
              } else if (event.key === 'ArrowRight') {
                event.preventDefault();
                moveSelection(optIndex, 1);
              }
            }}
            // 无 type 会默认提交表单（邮箱连接表单里也用到它）。
            type="button"
            className={cn(
              'relative z-10 inline-flex items-center justify-center gap-1.5 rounded-control px-2.5 text-xs transition-colors duration-base disabled:pointer-events-none',
              opt === value ? 'text-ink' : 'text-ink-3 hover:text-ink',
            )}
          >
            {Icon && (
              <Icon
                aria-hidden="true"
                className={cn('shrink-0', hideText ? 'size-4' : 'size-3.5')}
              />
            )}
            {!hideText && text}
          </button>
        );
        return hideText ? (
          <Tooltip content={text} key={opt}>
            {button}
          </Tooltip>
        ) : (
          <Fragment key={opt}>{button}</Fragment>
        );
      })}
    </div>
  );
}

export { SegmentedControl };
