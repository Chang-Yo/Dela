import { ProgressBar } from '@kynthos/ui/ProgressBar';
import { Button } from '@kynthos/ui/Button';
import { Popover, PopoverContent, PopoverTrigger } from '@kynthos/ui/Popover';
import { ProgressRing } from '@kynthos/ui/ProgressRing';

type ContextIndicatorUsage = {
  tokens: number | null;
  estimated?: boolean;
  contextWindow: number;
  percent: number | null;
};

function formatTokens(tokens: number): string {
  return tokens < 1000 ? String(tokens) : `${(tokens / 1000).toFixed(1).replace(/\.0$/, '')}K`;
}

function usageTone(percent: number | null): 'accent' | 'warning' | 'danger' {
  if (percent === null) return 'accent';
  if (percent >= 90) return 'danger';
  if (percent >= 70) return 'warning';
  return 'accent';
}

function ContextIndicator({
  usage,
  cacheHitLabel,
  cacheHitRate,
}: {
  usage: ContextIndicatorUsage;
  cacheHitLabel: string;
  cacheHitRate: string;
}) {
  const tone = usageTone(usage.percent);
  const percentText = usage.percent === null ? null : usage.percent.toFixed(1).replace(/\.0$/, '');
  const triggerLabel = percentText === null ? '上下文占用' : `上下文占用 ${percentText}%`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          aria-label={triggerLabel}
          data-slot="context-indicator"
          size="icon-sm"
          title={triggerLabel}
          variant="ghost"
        >
          <ProgressRing
            label="上下文占用"
            value={usage.percent ?? 0}
            className="size-4.5"
            tone={tone}
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="center"
        aria-label="上下文占用"
        className="w-60 px-3 py-2.5"
        side="top"
      >
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm font-medium text-ink">上下文</span>
          <span className="text-xs tabular-nums text-ink-3">
            {usage.tokens === null
              ? '—'
              : `${usage.estimated ? '约 ' : ''}${formatTokens(usage.tokens)}`}{' '}
            / {formatTokens(usage.contextWindow)}
            {percentText !== null && ` (${percentText}%)`}
          </span>
        </div>
        <ProgressBar
          className="mt-2"
          label="上下文占用"
          hideLabel
          value={usage.percent ?? 0}
          tone={tone}
        />
        <div className="mt-2 flex items-baseline justify-between gap-3">
          <span className="text-sm text-ink-2">{cacheHitLabel}</span>
          <span className="text-xs tabular-nums text-ink-3">{cacheHitRate}</span>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export { ContextIndicator, type ContextIndicatorUsage };
