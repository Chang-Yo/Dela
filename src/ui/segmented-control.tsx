import type { LucideIcon } from 'lucide-react';
import { cn } from './lib/cn';

function SegmentedControl<T extends string>({
  options,
  labels,
  icons,
  value,
  onValueChange,
  className,
  'aria-label': label,
}: {
  options: readonly T[];
  labels?: Readonly<Record<T, string>>;
  icons?: Readonly<Partial<Record<T, LucideIcon>>>;
  value: T | null;
  onValueChange: (value: T) => void;
  className?: string;
  'aria-label'?: string;
}) {
  return (
    <div
      className={cn('relative inline-grid select-none rounded-card bg-inset p-0.5', className)}
      data-slot="segmented-control"
      style={{
        gridTemplateColumns: `repeat(${options.length}, 1fr)`,
        anchorScope: '--selected-segment',
      }}
      role="group"
      aria-label={label}
    >
      {options.map((opt) => {
        const Icon: LucideIcon | undefined = icons?.[opt];
        return (
          <button
            key={opt}
            aria-pressed={opt === value}
            style={opt === value ? { anchorName: '--selected-segment' } : undefined}
            onClick={() => onValueChange(opt)}
            // 无 type 会默认提交表单（邮箱连接表单里也用到它）。
            type="button"
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-control px-2.5 py-1 text-xs
            transition-colors duration-base
            ${opt === value ? 'text-ink' : 'text-ink-3 hover:text-ink'}`}
          >
            {Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0" />}
            {labels?.[opt] ?? opt}
          </button>
        );
      })}
      {value !== null && options.includes(value) && (
        <span
          aria-hidden
          className="pointer-events-none absolute rounded-control bg-surface shadow-hairline transition-[left,right] duration-slow ease-out-strong"
          style={{
            positionAnchor: '--selected-segment',
            left: 'anchor(left)',
            right: 'anchor(right)',
            top: 'anchor(top)',
            bottom: 'anchor(bottom)',
          }}
        />
      )}
    </div>
  );
}

export { SegmentedControl };
