import { Paperclip, RefreshCw, Search, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type { MailFolderInfo, MailMessageSummary } from '../contract';
import { senderLabel, formatMailDate } from './mail-format';
import { cn } from '../../../ui/lib/cn';
import { PanelHeader } from '../../../ui/panel-header';
import { Skeleton } from '../../../ui/skeleton';
import { SearchInput } from '../../../ui/search-input';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';

type Props = {
  className?: string;
  selectedFolder: MailFolderInfo | null;
  filteredMessages: MailMessageSummary[];
  selectedMessageId: number | null;
  listLoading: boolean;
  search: string;
  setSearch: (value: string) => void;
  syncBusy: boolean;
  syncLabel: string;
  onSync: () => Promise<void>;
  onSelect: (id: number) => void;
};

export function MailMessageList({
  className,
  selectedFolder,
  filteredMessages,
  selectedMessageId,
  listLoading,
  search,
  setSearch,
  syncBusy,
  syncLabel,
  onSync,
  onSelect,
}: Props) {
  const [refreshRequested, setRefreshRequested] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  const spinning = syncBusy || refreshRequested;
  const open = searchOpen || Boolean(search);
  const searchAction = open ? '关闭搜索' : '搜索邮件';

  const closeSearch = () => {
    setSearch('');
    setSearchOpen(false);
    searchButton.current?.focus();
  };

  const refresh = () => {
    setRefreshRequested(true);
    // 同步开始的状态推送先于 sync() 返回，此时 syncBusy 已接手转圈。
    Promise.resolve(onSync()).finally(() => setRefreshRequested(false));
  };

  return (
    <section className={cn('flex min-h-0 flex-col', className)}>
      <PanelHeader
        className="relative gap-1"
        size="lg"
        onKeyDown={(event) => {
          if (!open || event.key !== 'Escape') return;
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          event.preventDefault();
          closeSearch();
        }}
      >
        <div
          inert={open}
          className={cn(
            'flex min-w-0 flex-1 items-center gap-1 transition-[opacity,translate] duration-slow ease-out-strong motion-reduce:transition-none',
            open && '-translate-x-1 opacity-0',
          )}
        >
          <div className="flex min-w-0 items-baseline gap-1.5">
            <strong className="truncate text-sm font-semibold text-ink">
              {selectedFolder?.name ?? '邮件'}
            </strong>
            <small className="shrink-0 truncate text-xs tabular-nums text-ink-3">
              {`${filteredMessages.length} 封`}
            </small>
          </div>
          <div className="flex-1" />
          <Tooltip content={syncLabel || '同步邮件'}>
            <span className="inline-flex">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="同步邮件"
                className="disabled:cursor-wait"
                disabled={spinning}
                onClick={refresh}
              >
                <RefreshCw className={cn(spinning && 'animate-spin')} strokeWidth={1.8} />
              </Button>
            </span>
          </Tooltip>
        </div>
        <div className="pointer-events-none absolute inset-x-2 top-1/2 -translate-y-1/2">
          <div
            id="mail-message-search"
            className={cn(
              'ml-auto h-8 overflow-hidden rounded-control bg-field shadow-hairline transition-[width,opacity] duration-slow ease-out-strong motion-reduce:transition-none focus-within:shadow-focus',
              open ? 'pointer-events-auto w-full' : 'w-8 opacity-0',
            )}
          >
            {open && (
              <SearchInput
                autoFocus
                aria-label="搜索邮件"
                className="pe-9 [&_input]:placeholder:text-ellipsis"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索邮件…"
                value={search}
                variant="ghost"
              />
            )}
          </div>
        </div>
        <Tooltip content={searchAction}>
          <Button
            ref={searchButton}
            aria-controls="mail-message-search"
            aria-expanded={open}
            aria-label={searchAction}
            className="relative"
            onClick={() => (open ? closeSearch() : setSearchOpen(true))}
            size="icon-sm"
            variant="ghost"
          >
            {open ? <X strokeWidth={1.8} /> : <Search strokeWidth={1.8} />}
          </Button>
        </Tooltip>
      </PanelHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-1.5 py-1">
        {listLoading && filteredMessages.length === 0 && (
          <div aria-label="正在加载邮件" className="grid gap-1 py-1" role="status">
            {Array.from({ length: 5 }, (_, index) => (
              <div className="flex gap-2.5 px-2.5 py-2" key={index}>
                <Skeleton className="mt-1.5 size-1.5 shrink-0 rounded-full" />
                <div className="grid min-w-0 flex-1 gap-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <Skeleton className="h-3.5 w-2/5" />
                    <Skeleton className="h-3 w-12 shrink-0" />
                  </div>
                  <Skeleton className="h-3.5 w-3/4" />
                  <Skeleton className="h-3 w-11/12" />
                </div>
              </div>
            ))}
          </div>
        )}
        {!listLoading && filteredMessages.length === 0 && (
          <p className="p-4 text-xs text-ink-3">{search ? '没有匹配的邮件' : '此文件夹暂无邮件'}</p>
        )}
        {filteredMessages.map((message) => {
          const selected = message.id === selectedMessageId;
          return (
            <button
              className={cn(
                'flex w-full gap-2.5 rounded-card px-2.5 py-2 text-left transition-colors duration-base',
                selected ? 'bg-selected' : 'hover:bg-hover',
              )}
              key={message.id}
              onClick={() => onSelect(message.id)}
              type="button"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'mt-[0.4375rem] size-1.5 shrink-0 rounded-full',
                  message.seen ? 'bg-transparent' : 'bg-accent',
                )}
              />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="flex min-w-0 items-baseline justify-between gap-3">
                  <strong
                    className={cn(
                      'min-w-0 truncate text-sm',
                      message.seen ? 'font-normal text-ink-2' : 'font-semibold text-ink',
                    )}
                  >
                    {senderLabel(message)}
                  </strong>
                  <span className="shrink-0 text-xs tabular-nums text-ink-3">
                    {formatMailDate(message.date)}
                  </span>
                </span>
                <span className="flex items-center gap-1.5 overflow-hidden">
                  <span
                    className={cn(
                      'truncate text-sm',
                      message.seen ? 'text-ink-2' : 'font-medium text-ink',
                    )}
                  >
                    {message.subject ?? '(无主题)'}
                  </span>
                  {message.hasAttachments && (
                    <Paperclip
                      aria-label="含附件"
                      className="size-3 shrink-0 text-ink-3"
                      strokeWidth={1.8}
                    />
                  )}
                </span>
                <span className="truncate text-xs text-ink-3">{message.snippet ?? ''}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
