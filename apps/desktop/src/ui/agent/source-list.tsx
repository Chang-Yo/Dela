import { useState, type ComponentProps } from 'react';
import { cn } from '@dela-internal/components/lib/cn';
import { Token } from '@kynthos/ui/Token';

type SourceItem = {
  key: string;
  url: string;
  title: string;
  label: string;
  iconUrls: string[];
};

function SourceList({
  items,
  className,
  ...props
}: ComponentProps<'ul'> & { items: SourceItem[] }) {
  return (
    <ul
      className={cn('flex min-w-0 flex-wrap gap-1.5', className)}
      data-slot="source-list"
      {...props}
    >
      {items.map((item) => (
        <li key={item.key} className="min-w-0 max-w-full">
          <Token
            href={item.url}
            label={item.title}
            icon={<SourceListIcon item={item} />}
            size="sm"
            className="max-w-40"
            title={`${item.title} · ${item.label}`}
          />
        </li>
      ))}
    </ul>
  );
}

function SourceListIcon({ item }: { item: SourceItem }) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const icon = item.iconUrls[attempt];
  return (
    <span
      aria-hidden
      className="relative flex size-4 shrink-0 items-center justify-center rounded-chip bg-fill text-xs leading-none font-medium text-ink uppercase"
      data-slot="source-list-icon"
    >
      {!loaded && item.label[0]}
      {icon && (
        <img
          alt=""
          data-kynthos-theme="light"
          className={cn(
            'absolute size-full rounded-chip theme-light bg-surface object-contain',
            !loaded && 'opacity-0',
          )}
          decoding="async"
          fetchPriority="low"
          loading="lazy"
          onError={() => setAttempt(attempt + 1)}
          onLoad={() => setLoaded(true)}
          referrerPolicy="no-referrer"
          src={icon}
        />
      )}
    </span>
  );
}

export { SourceList };
