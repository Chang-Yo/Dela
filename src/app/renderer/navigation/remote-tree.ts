// 目录按层加载，短期保留缓存；普通变化只刷新对应层，重连由监视端补报展开目录。
import { useEffect, useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { type WorkspaceEntry, hiddenWorkspaceNames } from '../../../modules/workspace/contract';
import type { RemoteDirectoryEntry } from '../../../modules/remotes/contract';
import { remoteNodeId } from '../../../modules/remotes/contract';
import { onWorkspaceEvent, workspaceClient } from '../../../modules/workspace/view';
import { remoteAccent, useRemoteChannels } from '../../../modules/remotes/view';
import type { ExplorerItem } from '../../../modules/workspace/view';
import { useRemoteActivity } from './remote-activity';
import { useRemoteConnections } from './remote-connections';
import { errorMessage } from '../../../core/protocol/contract';

const trimSlash = (path: string) => path.replace(/\/+$/, '') || '/';

const CHANGE_DEBOUNCE_MS = 300;

const WATCH_DEBOUNCE_MS = 150;

const directoryQueries = ['workspace', 'listDirectory'];

function createRemoteWatcher() {
  const reported = new Map<string, string>();
  let wanted = new Map<string, string[]>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = undefined;
    for (const projectId of reported.keys()) if (!wanted.has(projectId)) wanted.set(projectId, []);
    for (const [projectId, paths] of wanted) {
      const serialized = paths.join('\n');
      if (reported.get(projectId) === serialized) continue;
      reported.set(projectId, serialized);
      void workspaceClient.watchRemoteDirectories({ projectId, paths }).catch((error: unknown) => {
        console.warn('[workspace] 上报远端监视目录失败', error);
        reported.delete(projectId);
      });
    }
  };
  return {
    report(next: Map<string, string[]>) {
      wanted = next;
      timer ??= setTimeout(flush, WATCH_DEBOUNCE_MS);
    },
    dispose() {
      clearTimeout(timer);
      timer = undefined;
      wanted = new Map();
      for (const projectId of reported.keys())
        void workspaceClient.watchRemoteDirectories({ projectId, paths: [] }).catch(() => {});
      reported.clear();
    },
  };
}

export const remoteTitle = (destination: string | undefined, path: string) =>
  destination ? `${destination}:${trimSlash(path)}` : trimSlash(path);

export interface RemoteTree {
  items: ExplorerItem[];
  destinations: Record<string, string>;
  status: string | null;
  degraded: string | null;
  connecting: boolean;
}

/** 传入的必须是这棵树里可见的条目（外加 rootId）：展开态被多棵树共用，不可见的远程项目不该触发远端请求。 */
export function useRemoteTree(
  entries: WorkspaceEntry[],
  expanded: string[],
  rootId: string | null,
): RemoteTree {
  const queryClient = useQueryClient();
  const setPhase = useRemoteActivity((state) => state.setPhase);
  const rootActivity = useRemoteActivity((state) => (rootId ? state.byProject[rootId] : undefined));
  const connections = useRemoteConnections();
  const destinations = Object.fromEntries(
    Object.entries(connections).map(([id, connection]) => [id, connection.host]),
  );
  const [watcher] = useState(createRemoteWatcher);
  const isOpen = (key: string) => key === rootId || expanded.includes(key);

  const projects = entries.filter(
    (entry) => entry.kind === 'project' && entry.remoteId && entry.path,
  );
  const channels = Object.values(useRemoteChannels(projects.length > 0));
  const keyOf = (project: WorkspaceEntry, path: string) =>
    trimSlash(project.path!) === path ? project.id : remoteNodeId(project.id, path);

  const openDirectories: { key: string; projectId: string; path: string; root: boolean }[] = [];
  const visit = (project: WorkspaceEntry, path: string, key: string) => {
    if (!isOpen(key)) return;
    openDirectories.push({ key, projectId: project.id, path, root: key === project.id });
    const listing = queryClient.getQueryData<RemoteDirectoryEntry[]>([
      ...directoryQueries,
      project.id,
      path,
    ]);
    for (const child of listing ?? [])
      if (child.directory) visit(project, child.path, keyOf(project, child.path));
  };
  for (const project of projects) visit(project, trimSlash(project.path!), project.id);

  const results = useQueries({
    queries: openDirectories.map(({ projectId, path, root }) => ({
      queryKey: [...directoryQueries, projectId, path],
      gcTime: 5 * 60_000,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        if (root && !queryClient.getQueryData([...directoryQueries, projectId, path]))
          setPhase(projectId, 'connecting');
        try {
          const entries = await workspaceClient.listDirectory(
            root ? projectId : remoteNodeId(projectId, path),
          );
          const items = entries.map((entry) => ({
            name: entry.name,
            path: entry.path!,
            directory: entry.kind !== 'file',
            size: entry.size ?? null,
            modifiedAt: entry.modifiedAt ?? null,
          }));
          if (root) if (!signal.aborted) setPhase(projectId, 'ready');
          return items;
        } catch (cause) {
          const reason = `读取失败 ${path}：${errorMessage(cause)}`;
          if (root) if (!signal.aborted) setPhase(projectId, 'failed', reason);
          throw new Error(reason);
        }
      },
    })),
  });
  const listings: Record<string, RemoteDirectoryEntry[]> = {};
  openDirectories.forEach(({ key }, index) => {
    const data = results[index]?.data;
    if (data) listings[key] = data;
  });

  const watchKey = openDirectories
    .map(({ projectId, path }) => `${projectId}\t${path}`)
    .sort()
    .join('\n');
  useEffect(() => {
    const byProject = new Map<string, string[]>();
    for (const { projectId, path } of openDirectories)
      byProject.set(projectId, [...(byProject.get(projectId) ?? []), path].sort());
    watcher.report(byProject);
  }, [watcher, watchKey]);
  useEffect(() => watcher.dispose, [watcher]);

  useEffect(() => {
    const changed = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = async () => {
      while (changed.size) {
        const paths = new Set(changed);
        changed.clear();
        const filters = {
          queryKey: directoryQueries,
          predicate: (query: { queryKey: readonly unknown[] }) =>
            paths.has(query.queryKey[3] as string),
        };
        // IPC 请求无法取消，先等已有读取结束，再合并读取期间收到的变化。
        await queryClient.refetchQueries(
          { ...filters, type: 'active', fetchStatus: 'fetching' },
          { cancelRefetch: false },
        );
        for (const path of paths) changed.delete(path);
        await queryClient.invalidateQueries(filters, { cancelRefetch: false });
      }
      timer = undefined;
    };
    const stop = onWorkspaceEvent('remoteChange', (path) => {
      changed.add(trimSlash(path));
      if (timer !== undefined) return;
      timer = setTimeout(() => void flush(), CHANGE_DEBOUNCE_MS);
    });
    return () => {
      clearTimeout(timer);
      changed.clear();
      stop();
    };
  }, [queryClient]);

  const items: ExplorerItem[] = [];
  for (const project of projects) {
    if (!isOpen(project.id)) continue;
    const destination = project.remoteId ? destinations[project.remoteId] : undefined;
    const accent = remoteAccent(project.remoteId, 'text');
    const walk = (path: string, parentId: string | null) => {
      for (const child of listings[keyOf(project, path)] ?? []) {
        if (hiddenWorkspaceNames.has(child.name)) continue;
        const childKey = remoteNodeId(project.id, child.path);
        items.push({
          id: childKey,
          parentId,
          name: child.name,
          size: child.size ?? undefined,
          modifiedAt: child.modifiedAt ?? undefined,
          container: child.directory,
          readOnly: false,
          accent: child.directory ? undefined : accent,
          title: remoteTitle(destination, child.path),
        });
        if (child.directory && expanded.includes(childKey)) walk(child.path, childKey);
      }
    };
    walk(trimSlash(project.path!), project.id === rootId ? null : project.id);
  }

  const status = results.find((result) => result.isError)?.error.message ?? null;

  const visible = channels.filter((channel) =>
    projects.some((project) => destinations[project.remoteId!] === channel.destination),
  );
  const unavailable = visible.find((channel) => channel.state === 'unavailable');
  const reconnecting = visible.find((channel) => channel.state === 'reconnecting');
  const degradedText = unavailable
    ? `${unavailable.destination} 的远程项目暂时不可用：${unavailable.reason}`
    : reconnecting
      ? `与 ${reconnecting.destination} 的连接中断，正在重连；远端正在运行的命令不受影响`
      : null;

  const connecting = rootActivity?.phase === 'connecting' && items.length === 0;

  return { items, destinations, status, degraded: degradedText, connecting };
}
