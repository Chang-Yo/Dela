import { ChevronRight, HardDrive, LibraryBig } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import type { DocumentContent, WorkspaceEntry } from '@dela-agent/platform/protocol/workbench';
import type { ExplorerSectionProps } from '@dela-agent/workbench';
import { libraryEntriesOf, mergeReferences, personalRoot } from './personal.js';

export interface LibrarySource {
  prefix: string;
  Section: ComponentType<ExplorerSectionProps>;
  read(id: string): Promise<DocumentContent>;
  exportToProject(id: string, parentId: string): Promise<WorkspaceEntry>;
  title?(id: string, client: QueryClient): string | undefined;
  fromLink?(url: string, client: QueryClient): string | undefined;
  references?: {
    queryKey: readonly unknown[];
    queryFn(): Promise<{ path: string; title: string }[]>;
  };
}

export function createLibrary(contributions: readonly LibrarySource[]) {
  const sources = new Map<string, LibrarySource>();
  for (const source of contributions) {
    if (
      !source.prefix ||
      [...sources].some(
        ([prefix, other]) =>
          source !== other &&
          (source.prefix.startsWith(prefix) || prefix.startsWith(source.prefix)),
      )
    )
      throw new Error('资料来源前缀重复或无效 ' + source.prefix);
    sources.set(source.prefix, source);
  }
  const sections = [...sources.values()];
  const of = (id: string) => sections.find((source) => id.startsWith(source.prefix));
  function Panel({
    children,
    rootId,
    ...props
  }: ExplorerSectionProps & { children: ReactNode; rootId: string }) {
    const open = props.expanded.includes(rootId) || Boolean(props.query.trim());
    return (
      <>
        {sections.map(({ prefix, Section }) => (
          <Section key={prefix} {...props} />
        ))}
        <button
          type="button"
          aria-expanded={open}
          className="flex h-8 w-full items-center gap-1 px-3 text-left text-xs font-medium text-ink-3 hover:text-ink"
          onClick={() => props.onExpand(rootId, !open)}
        >
          <ChevronRight
            aria-hidden
            className={`size-3 shrink-0 transition-transform duration-base motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}
          />
          <HardDrive className="size-4 shrink-0" />
          <span className="truncate" title="我的文件">
            我的文件
          </span>
        </button>
        {open && <div className="pl-3">{children}</div>}
      </>
    );
  }
  return {
    nav: { id: 'sources' as const, label: '资料', icon: LibraryBig },
    Panel,
    root: personalRoot,
    entries: libraryEntriesOf,
    references: sections.flatMap((source) => source.references ?? []),
    mergeReferences,
    of,
    title: (id: string, client: QueryClient) => of(id)?.title?.(id, client),
    fromLink(url: string, client: QueryClient) {
      for (const source of sections) {
        const id = source.fromLink?.(url, client);
        if (id && of(id) === source) return id;
      }
    },
  };
}
