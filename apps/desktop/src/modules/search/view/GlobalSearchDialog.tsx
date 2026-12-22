import { SearchInput } from '@kynthos/ui/SearchInput';
import { Button } from '@kynthos/ui/Button';
import { useState, type KeyboardEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useDebounce } from 'use-debounce';
import {
  X,
  CircleCheckBig,
  FileText,
  FolderKanban,
  Mail,
  MessageSquare,
  Settings,
  Timer,
  type LucideIcon,
} from 'lucide-react';
import { createClient } from '@dela-agent/platform/contract';
import { cn } from '@dela-internal/components/lib/cn';
import {
  SEARCH_LIMIT,
  searchContract,
  type SearchHit,
  type SearchIcon,
} from '../../../../../../host/search/contract';
import { ErrorText } from '@kynthos/ui/ErrorText';
import { EmptyState } from '@kynthos/ui/EmptyState';
import { Spinner } from '@kynthos/ui/Spinner';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from '@kynthos/ui/Dialog';

const search = createClient(searchContract, window.dela?.bridge);

const groupIcons: Record<SearchIcon, LucideIcon> = {
  folder: FolderKanban,
  message: MessageSquare,
  mail: Mail,
  file: FileText,
  check: CircleCheckBig,
  settings: Settings,
  timer: Timer,
};

const listId = 'global-search-results';
const optionId = (index: number) => `global-search-result-${index}`;

export function GlobalSearchDialog({
  onOpenChange,
  onSelect,
  open,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (hit: SearchHit) => void;
}) {
  const [query, setQuery] = useState('');
  // 输入法组合中的拼音只显示在输入框里，选词上屏后才成为搜索词。
  const [term, setTerm] = useState('');
  // 主进程查询是同步的，防抖避免逐字查询。
  const [debouncedTerm] = useDebounce(term.trim(), 180);
  const results = useQuery({
    queryKey: ['search', debouncedTerm],
    queryFn: () => search.query(debouncedTerm),
    enabled: open,
    // 新结果到达前保留旧结果，列表不会先闪成加载状态。
    placeholderData: keepPreviousData,
  });
  const groups = results.data ?? [];
  const hits = groups.flatMap((group) => group.hits);
  // 选中项只对产生它的那批结果有效；新结果到达后回到第一项。
  const [selection, setSelection] = useState({ batch: -1, index: -1 });
  const selectedIndex =
    selection.batch === results.dataUpdatedAt ? selection.index : hits.length ? 0 : -1;
  const select = (index: number) => setSelection({ batch: results.dataUpdatedAt, index });
  const hasContent = hits.length > 0;
  const isRecent = !term.trim();
  const busy = results.isFetching;
  const error = results.error?.message ?? null;

  const activate = (hit: SearchHit) => {
    onSelect(hit);
    onOpenChange(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && hasContent) {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const next = (selectedIndex + delta + hits.length) % hits.length;
      select(next);
      document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const selected = hits[selectedIndex];
    if (event.key === 'Enter' && selected) {
      event.preventDefault();
      activate(selected);
    }
  };

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        hasCloseButton={false}
        className="flex max-h-[calc(100dvh-var(--spacing)*8)] w-[calc(100%-var(--spacing)*8)] max-w-xl flex-col overflow-hidden p-0"
      >
        <div className="flex items-center gap-2.5 border-b px-4 py-2.5">
          <DialogTitle className="sr-only">全局搜索</DialogTitle>
          <DialogDescription className="sr-only">
            搜索本机的项目、聊天、设置以及已启用模块同步的内容。
          </DialogDescription>
          <SearchInput
            type="text"
            variant="ghost"
            aria-activedescendant={selectedIndex >= 0 ? optionId(selectedIndex) : undefined}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded={hasContent}
            aria-label="全局搜索"
            className="flex-1"
            maxLength={200}
            onChange={(event) => {
              setQuery(event.target.value);
              if (!(event.nativeEvent as InputEvent).isComposing) setTerm(event.target.value);
            }}
            onCompositionEnd={(event) => setTerm(event.currentTarget.value)}
            onKeyDown={handleKeyDown}
            placeholder="搜索项目、聊天、资料或设置…"
            role="combobox"
            value={query}
          />
          {busy ? <Spinner className="shrink-0 text-ink-3" /> : null}
          <DialogClose asChild>
            <Button variant="ghost" size="icon-xs" aria-label="关闭搜索">
              <X />
            </Button>
          </DialogClose>
        </div>
        <div className="h-80 min-h-0 overflow-y-auto p-2">
          {error && !hasContent ? (
            <ErrorText size="sm" className="px-3 py-5">
              {error}
            </ErrorText>
          ) : null}
          {!hasContent && busy ? (
            <div className="flex items-center gap-2 px-3 py-5 text-sm text-ink-3" role="status">
              <Spinner />
              正在获取本地已同步的数据…
            </div>
          ) : null}
          {!hasContent && !busy && !error ? (
            <EmptyState
              title={isRecent ? '还没有可显示的最近记录。' : '没有找到匹配的本地数据。'}
            />
          ) : null}
          {hasContent ? (
            <div id={listId} role="listbox">
              <p className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-ink-3">
                {isRecent ? '本地记录' : '搜索结果'}
              </p>
              {groups.map((group) => {
                const Icon = groupIcons[group.icon];
                return (
                  <section className="mt-1" key={group.id}>
                    <h3 className="flex items-center gap-2 px-2.5 py-1 text-xs font-medium text-ink-3">
                      <Icon aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                      {group.truncated ? `${group.label}（最多 ${SEARCH_LIMIT} 条）` : group.label}
                    </h3>
                    {group.hits.map((hit) => {
                      const index = hits.indexOf(hit);
                      return (
                        <div
                          aria-selected={selectedIndex === index}
                          className={cn(
                            'flex cursor-pointer items-center gap-2.5 rounded-card px-2.5 py-2 outline-none transition-colors',
                            selectedIndex === index ? 'bg-selected text-ink' : 'hover:bg-hover',
                          )}
                          id={optionId(index)}
                          key={`${group.id}-${hit.id}`}
                          onClick={() => activate(hit)}
                          onMouseMove={() => select(index)}
                          role="option"
                        >
                          <span
                            aria-hidden="true"
                            className="grid size-7 shrink-0 place-items-center rounded-control bg-inset"
                          >
                            <Icon className="size-4 text-ink-3" strokeWidth={1.8} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{hit.title}</span>
                            {hit.subtitle ? (
                              <span className="mt-0.5 block truncate text-xs text-ink-3">
                                {hit.subtitle}
                              </span>
                            ) : null}
                          </span>
                        </div>
                      );
                    })}
                  </section>
                );
              })}
              {error ? (
                <p className="px-3 py-2 text-xs text-danger" role="status">
                  {error}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-3 border-t px-4 py-1.5 text-xs text-ink-3">
          <span>↑↓ 选择</span>
          <span>↵ 打开</span>
          <span className="ml-auto">Esc 关闭</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
