import { useState, type RefObject } from 'react';
import { List } from 'lucide-react';
import GithubSlugger, { slug } from 'github-slugger';
import { showToast } from '../../../ui/toast';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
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
      <Tooltip content="目录">
        <PopoverTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label="目录">
            <List />
          </Button>
        </PopoverTrigger>
      </Tooltip>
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

const headingSelector = 'h1, h2, h3, h4, h5, h6';

function headingTop(root: HTMLElement, heading: HTMLElement) {
  for (
    let parent = heading.parentElement;
    parent && parent !== root;
    parent = parent.parentElement
  ) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  return (
    root.scrollTop +
    heading.getBoundingClientRect().top -
    root.getBoundingClientRect().top -
    4 * parseFloat(getComputedStyle(document.documentElement).fontSize)
  );
}

export function markdownAnchorTop(root: HTMLElement, fragment: string) {
  if (!fragment) return 0;
  for (const anchor of root.querySelectorAll<HTMLElement>('[id], a[name]')) {
    // HTML 清洗会给脚注等锚点加上 user-content- 前缀。
    if (
      anchor.id === fragment ||
      anchor.id === 'user-content-' + fragment ||
      anchor.getAttribute('name') === fragment
    )
      return headingTop(root, anchor);
  }
  const slugger = new GithubSlugger();
  const target = slug(fragment);
  for (const heading of root.querySelectorAll<HTMLElement>(headingSelector)) {
    if (slugger.slug(heading.textContent.trim()) === target) return headingTop(root, heading);
  }
  showToast({ variant: 'error', title: '找不到对应章节', description: fragment });
  return root.scrollTop;
}

export function MarkdownOutline({ rootRef }: { rootRef: RefObject<HTMLDivElement | null> }) {
  return (
    <DocumentOutline
      read={async () =>
        [...(rootRef.current?.querySelectorAll<HTMLElement>(headingSelector) ?? [])].map(
          (heading) => ({
            title: heading.textContent ?? '',
            level: Number(heading.tagName.slice(1)) - 1,
            select: () => {
              const root = rootRef.current;
              if (root) root.scrollTop = headingTop(root, heading);
            },
          }),
        )
      }
    />
  );
}
