import { useState, type RefObject } from 'react';
import { List } from 'lucide-react';
import { Button } from '../../../ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/popover';
import { errorMessage } from '../../../core/protocol/contract';

export interface OutlineItem {
  title: string;
  level: number;
  select: () => void;
}

export function DocumentOutline({ read }: { read: () => Promise<OutlineItem[]> }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<OutlineItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) return;
        setLoading(true);
        setError('');
        void read()
          .then(setItems)
          .catch((cause) => setError(errorMessage(cause)))
          .finally(() => setLoading(false));
      }}
    >
      <PopoverTrigger asChild>
        <Button size="icon-xs" variant="ghost" aria-label="目录" title="目录">
          <List />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-1">
        <nav
          aria-label="文档目录"
          className="max-h-80 overflow-y-auto"
          data-slot="document-outline-content"
        >
          {loading ? (
            <p className="p-3 text-xs text-ink-3">正在读取目录…</p>
          ) : error ? (
            <p role="alert" className="p-3 text-xs text-danger">
              {error}
            </p>
          ) : !items.length ? (
            <p className="p-3 text-xs text-ink-3">暂无目录</p>
          ) : (
            items.map((item, index) => (
              <button
                key={index}
                type="button"
                className="flex w-full items-center gap-2 rounded-control py-1.5 pr-2 text-left text-sm hover:bg-hover"
                style={{ paddingLeft: `${0.5 + Math.min(item.level, 6) * 0.75}rem` }}
                onClick={() => {
                  item.select();
                  setOpen(false);
                }}
              >
                <span aria-hidden className="shrink-0 text-[0.625rem] leading-none text-ink-3">
                  {item.level === 0 ? '●' : item.level === 1 ? '○' : '·'}
                </span>
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
              </button>
            ))
          )}
        </nav>
      </PopoverContent>
    </Popover>
  );
}

export function MarkdownOutline({ rootRef }: { rootRef: RefObject<HTMLDivElement | null> }) {
  return (
    <DocumentOutline
      read={async () =>
        [...(rootRef.current?.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6') ?? [])].map(
          (heading) => ({
            title: heading.textContent ?? '',
            level: Number(heading.tagName.slice(1)) - 1,
            select: () => {
              const root = rootRef.current;
              if (root)
                root.scrollTop +=
                  heading.getBoundingClientRect().top -
                  root.getBoundingClientRect().top -
                  4 * parseFloat(getComputedStyle(document.documentElement).fontSize);
            },
          }),
        )
      }
    />
  );
}
