import { useEffect, useEffectEvent, useState, type Ref } from 'react';
import { ArrowDown, ArrowUp, Search, X } from 'lucide-react';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { Input } from '../../../ui/input';
import { cn } from '../../../ui/lib/cn';
import type { PageView } from './store';

interface FindResult {
  requestId: number;
  activeMatchOrdinal: number;
  matches: number;
  finalUpdate: boolean;
}

export function BrowserFind({
  view,
  input,
  onClose,
}: {
  view: PageView;
  input: Ref<HTMLInputElement>;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<FindResult | null>(null);
  const dismiss = useEffectEvent(onClose);
  useEffect(() => {
    const found = (event: Event) => {
      const next = (event as Event & { result: FindResult }).result;
      setResult((current) => (current?.requestId === next.requestId ? next : current));
    };
    const navigate = () => dismiss();
    view.addEventListener('found-in-page', found);
    view.addEventListener('did-navigate', navigate);
    return () => {
      view.removeEventListener('found-in-page', found);
      view.removeEventListener('did-navigate', navigate);
      if (view.isConnected) view.stopFindInPage('clearSelection');
    };
  }, [view]);

  const find = (text: string, forward = true) => {
    setQuery(text);
    if (!text) {
      view.stopFindInPage('clearSelection');
      setResult(null);
      return;
    }
    // Electron 用 findNext 表示是否从头计算匹配，连续跳转时复用已有结果。
    const requestId = view.findInPage(text, { forward, findNext: text !== query });
    setResult({ requestId, activeMatchOrdinal: 0, matches: 0, finalUpdate: false });
  };
  const close = () => {
    onClose();
    view.focus();
  };
  const status = !result
    ? ''
    : !result.finalUpdate
      ? '查找中'
      : result.matches
        ? `${result.activeMatchOrdinal} / ${result.matches}`
        : '无结果';
  return (
    <div
      role="search"
      aria-label="网页内查找"
      className="flex h-7 min-w-0 flex-1 items-center rounded-control bg-ink/5 px-0.5 shadow-hairline focus-within:bg-surface/80 focus-within:shadow-focus @3xs:gap-0.5 @3xs:px-1 @xl:w-80 @xl:flex-none dark:bg-field dark:focus-within:bg-field"
      onMouseDown={(event) => {
        if (event.target instanceof Element && event.target.closest('button'))
          event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (!event.nativeEvent.isComposing && event.key === 'Escape') {
          event.preventDefault();
          close();
        }
      }}
    >
      <Search aria-hidden className="ml-1 hidden size-3.5 shrink-0 text-ink-3 @3xs:block" />
      <Input
        ref={input}
        autoFocus
        variant="ghost"
        className="h-7 min-w-0 flex-1 px-1"
        aria-label="在网页中查找"
        placeholder="查找"
        spellCheck={false}
        value={query}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => find(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.key !== 'Enter' || !query) return;
          event.preventDefault();
          find(query, !event.shiftKey);
        }}
      />
      <Tooltip content="上一个匹配" shortcut={['Shift', 'Enter']}>
        <Button
          size="icon-xs"
          variant="ghost"
          className="@max-3xs:size-5"
          aria-label="上一个匹配"
          disabled={!result?.matches}
          onClick={() => find(query, false)}
        >
          <ArrowUp />
        </Button>
      </Tooltip>
      <Tooltip content="下一个匹配" shortcut={['Enter']}>
        <Button
          size="icon-xs"
          variant="ghost"
          className="@max-3xs:size-5"
          aria-label="下一个匹配"
          disabled={!result?.matches}
          onClick={() => find(query)}
        >
          <ArrowDown />
        </Button>
      </Tooltip>
      <span
        role="status"
        title={status || undefined}
        className={cn(
          'w-12 shrink-0 truncate text-center text-xs text-ink-3 tabular-nums @3xs:w-16',
          result?.finalUpdate && !result.matches && 'text-danger',
        )}
      >
        {status}
      </span>
      <Tooltip content="关闭查找" shortcut={['Esc']}>
        <Button
          size="icon-xs"
          variant="ghost"
          className="@max-3xs:size-5"
          aria-label="关闭查找"
          onClick={close}
        >
          <X />
        </Button>
      </Tooltip>
    </div>
  );
}
