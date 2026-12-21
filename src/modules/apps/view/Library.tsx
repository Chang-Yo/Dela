import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Blocks, ChevronRight, Columns2, Ellipsis, Link2, RefreshCw } from 'lucide-react';
import type { AppLibraryEntry } from '@dela-agent/sdk';
import type { ExplorerSectionProps } from '@dela-agent/workbench';
import { errorMessage } from '@dela-agent/platform/contract';
import { Button } from '@dela-agent/ui/button';
import { cn } from '@dela-agent/ui/lib/cn';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@dela-agent/ui/dropdown-menu';
import { showToast } from '@dela-agent/ui/toast';
import { Explorer } from '../../workspace/view';
import { appsClient, useApps } from './client';

function parse(id: string) {
  const [, app, key, ...entry] = id.split(':');
  if (!app || !key || !entry.length) throw new Error('资料地址无效');
  return { id: app, key, entry: entry.join(':') };
}
const queryKey = (id: string, key: string) => ['apps', 'library', id, key] as const;

function AppSection({
  id,
  label,
  scope,
  props,
}: {
  id: string;
  label: string;
  scope: string;
  props: ExplorerSectionProps;
}) {
  const client = useQueryClient();
  const root = 'app:' + id + ':' + scope;
  const term = props.query.trim().toLocaleLowerCase();
  const open = props.expanded.includes(root) || !!term;
  const list = useQuery({
    queryKey: queryKey(id, scope),
    queryFn: () => appsClient.library({ id, key: scope }),
    enabled: open,
    staleTime: 60000,
  });
  const refresh = useMutation({
    mutationFn: () => appsClient.library({ id, key: scope, force: true }),
    onSuccess: (data) => client.setQueryData(queryKey(id, scope), data),
    onError: (error) =>
      showToast({ variant: 'error', title: '资料刷新失败', description: errorMessage(error) }),
  });
  const nodes = (list.data ?? []).map((item) => ({
    id: root + ':' + item.id,
    parentId: item.parentId === null ? null : root + ':' + item.parentId,
    name: item.name,
    container: item.kind === 'folder',
  }));
  const folders = new Set(nodes.filter((n) => n.container).map((n) => n.id));
  const matches = new Set<string>();
  if (term) {
    const parents = new Map(nodes.map((n) => [n.id, n.parentId]));
    for (const node of nodes) {
      if (!node.name.toLocaleLowerCase().includes(term)) continue;
      let next: string | null | undefined = node.id;
      while (next && !matches.has(next)) {
        matches.add(next);
        next = parents.get(next);
      }
    }
  }
  const items = term ? nodes.filter((n) => matches.has(n.id)) : nodes;
  return (
    <>
      <div className="flex items-center gap-1 rounded-control pr-2 text-ink-3 hover:bg-hover">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => props.onExpand(root, !open)}
          className="flex h-8 min-w-0 flex-1 items-center gap-1 pl-3 text-xs font-medium hover:text-ink"
        >
          <ChevronRight
            className={cn(
              'size-3 shrink-0 transition-transform duration-base',
              open && 'rotate-90',
            )}
          />
          <Blocks className="size-4 shrink-0" />
          <span className="truncate">{label}</span>
        </button>
        <Button
          variant="ghost"
          size="icon-xs"
          title={'刷新' + label}
          aria-label={'刷新' + label}
          disabled={list.isFetching || refresh.isPending}
          onClick={() => refresh.mutate()}
        >
          <RefreshCw className={cn((list.isFetching || refresh.isPending) && 'animate-spin')} />
        </Button>
      </div>
      {open &&
        (items.length ? (
          <div className="pl-3">
            <Explorer
              label={label}
              items={items}
              expanded={term ? [...matches] : props.expanded}
              selected={props.selected?.slice('source:'.length) ?? null}
              filtering={!!term}
              onExpand={props.onExpand}
              onSelect={(key) =>
                folders.has(key)
                  ? props.onExpand(key, !props.expanded.includes(key))
                  : props.onOpen('source:' + key)
              }
              onOpenToSide={(key) => {
                if (!folders.has(key)) props.onOpenToSide('source:' + key);
              }}
              actions={(node) =>
                node.container ? null : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-xs" aria-label={node.name + ' 的操作'}>
                        <Ellipsis />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      <DropdownMenuItem onSelect={() => props.onOpenToSide('source:' + node.id)}>
                        <Columns2 />
                        在侧边打开
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => props.onLink('source:' + node.id)}>
                        <Link2 />
                        复制到项目
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )
              }
            />
          </div>
        ) : (
          <p className="px-6 py-2 text-xs text-ink-3">
            {list.isLoading
              ? '正在读取资料…'
              : list.error
                ? errorMessage(list.error)
                : term
                  ? '没有匹配的资料'
                  : '暂无资料'}
          </p>
        ))}
    </>
  );
}

function AppSections(props: ExplorerSectionProps) {
  const { data } = useApps();
  return (
    <>
      {data?.map((app) =>
        app.enabled && app.library ? (
          <AppSection
            key={app.id + app.library.key}
            scope={app.library.key}
            id={app.id}
            label={app.library.label}
            props={props}
          />
        ) : null,
      )}
    </>
  );
}

export const appLibrary = {
  prefix: 'app:',
  Section: AppSections,
  references: { queryKey: ['apps', 'references'], queryFn: () => appsClient.references() },
  fromLink(url: string, client: QueryClient) {
    const parsed = URL.parse(url);
    if (parsed?.protocol !== 'https:' || parsed.username || parsed.password) return;
    const address = parsed.origin + parsed.pathname;
    for (const [query, items] of client.getQueriesData<AppLibraryEntry[]>({
      queryKey: ['apps', 'library'],
    })) {
      const match = items?.find((item) => item.links?.includes(address));
      if (match) return ['app', query[2], query[3], match.id].join(':');
    }
  },
  read: (id: string) => appsClient.read(parse(id)),
  exportToProject: (id: string, parentId: string) =>
    appsClient.exportToProject({ ...parse(id), parentId }),
  title: (source: string, client: QueryClient) => {
    if (!/^app:[^:]+:[a-f0-9]{64}:.+/.test(source)) return;
    const { id, key, entry } = parse(source);
    return client
      .getQueryData<AppLibraryEntry[]>(queryKey(id, key))
      ?.find((file) => file.id === entry)?.name;
  },
};
