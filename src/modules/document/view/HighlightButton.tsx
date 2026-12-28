import { ChevronDown, Highlighter } from 'lucide-react';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/popover';
import { CommentFloatAction } from '../../../ui/agent/comment-float';
import { cn } from '../../../ui/lib/cn';
import type { PdfMarkTone, PdfMarkStyle } from './pdf-selection';
const TONES: PdfMarkTone[] = ['blue', 'yellow', 'orange', 'pink', 'green'];
const TONE_LABELS: Record<PdfMarkTone, string> = {
  blue: '蓝色',
  yellow: '黄色',
  orange: '橙色',
  pink: '粉色',
  green: '绿色',
};
const STYLES: Array<{ value: PdfMarkStyle; label: string }> = [
  { value: 'block', label: '色块' },
  { value: 'underline', label: '下划线' },
  { value: 'squiggle', label: '波浪线' },
];

function StyleIcon({ style }: { style: PdfMarkStyle }) {
  if (style === 'block')
    return (
      <svg aria-hidden viewBox="0 0 14 8" width={14} height={8}>
        <rect fill="currentColor" height="6" rx="1.5" width="14" y="1" />
      </svg>
    );
  if (style === 'underline')
    return (
      <svg aria-hidden viewBox="0 0 14 8" width={14} height={8}>
        <path d="M1 4h12" stroke="currentColor" strokeLinecap="round" strokeWidth="2" fill="none" />
      </svg>
    );
  return (
    <svg aria-hidden viewBox="0 0 14 8" width={14} height={8}>
      <path
        d="M0 5q1.75-2.5 3.5 0t3.5 0 3.5 0 3.5 0"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.5"
        fill="none"
      />
    </svg>
  );
}

export function HighlightButton({
  tone,
  style,
  disabled,
  onApply,
  onChange,
  open,
  onOpenChange,
}: {
  tone: PdfMarkTone;
  style: PdfMarkStyle;
  disabled: boolean;
  onChange: (tone: PdfMarkTone, style: PdfMarkStyle) => void;
  onApply: (tone: PdfMarkTone, style: PdfMarkStyle) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Popover open={open && !disabled} onOpenChange={onOpenChange}>
      <div className="flex items-center">
        <CommentFloatAction
          disabled={disabled}
          onClick={() => {
            onOpenChange(false);
            onApply(tone, style);
          }}
        >
          <Highlighter aria-hidden className="@max-[320px]:hidden" />
          高亮
        </CommentFloatAction>
        <Tooltip content="高亮选项">
          <PopoverTrigger asChild>
            <Button
              aria-label="高亮选项"
              aria-expanded={open && !disabled}
              size="icon-xs"
              variant="ghost"
              disabled={disabled}
              onPointerDown={(event) => event.preventDefault()}
            >
              <ChevronDown
                className={cn('transition-transform duration-base', open && 'rotate-180')}
              />
            </Button>
          </PopoverTrigger>
        </Tooltip>
      </div>
      <PopoverContent
        side="top"
        align="start"
        className="w-auto p-0"
        data-selection-menu
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        <div className="flex flex-wrap items-center gap-2 p-1.5">
          <div className="flex items-center gap-1">
            {TONES.map((item) => (
              <Tooltip content={TONE_LABELS[item]} key={item}>
                <button
                  type="button"
                  aria-label={TONE_LABELS[item]}
                  aria-pressed={item === tone}
                  className={cn(
                    'size-5 rounded-full border',
                    item === tone ? 'border-ink' : 'border-transparent',
                  )}
                  style={{ background: `var(--mark-${item})` }}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => onChange(item, style)}
                />
              </Tooltip>
            ))}
          </div>
          <div className="flex items-center gap-1">
            {STYLES.map((item) => (
              <Tooltip content={item.label} key={item.value}>
                <button
                  type="button"
                  aria-label={item.label}
                  aria-pressed={item.value === style}
                  className={cn(
                    'flex h-6 items-center gap-1 rounded-control px-1.5 text-xs text-ink-2 hover:bg-hover',
                    item.value === style && 'bg-selected text-ink',
                  )}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => onChange(tone, item.value)}
                >
                  <StyleIcon style={item.value} />
                </button>
              </Tooltip>
            ))}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
