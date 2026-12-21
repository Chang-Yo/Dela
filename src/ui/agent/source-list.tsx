import { useState, type ComponentProps } from 'react';
import { cn } from '@dela-agent/ui/lib/cn';
import { Chip } from './chip';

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
          <Chip
            asChild
            className="h-6 gap-1.5 px-2 font-medium shadow-none transition-colors duration-base hover:bg-hover-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          >
            <a
              href={item.url}
              rel="noreferrer"
              target="_blank"
              title={`${item.title} · ${item.label}`}
            >
              <SourceListIcon item={item} />
              <span className="max-w-30 truncate">{item.title}</span>
            </a>
          </Chip>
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
