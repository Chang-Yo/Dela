// 导航视图状态（不持久化）；条目与会话事实由 workspace 镜像与注入的 sessions 数据提供。
import { create } from 'zustand';
import type { WorkspaceEntry } from '../../../modules/workspace/contract';
import {
  parseRemoteNodeId,
  remoteNodeId,
  withinRemotePath,
} from '../../../modules/remotes/contract';

export function ancestorChainOf(entries: WorkspaceEntry[], id: string): string[] {
  const remote = parseRemoteNodeId(id);
  const root = remote && entries.find((entry) => entry.id === remote.projectId)?.path;
  if (remote && root) {
    let path = root.replace(/\/+$/, '') || '/';
    if (withinRemotePath(path, remote.path)) {
      const chain = [remote.projectId];
      for (const segment of remote.path.slice(path.length).split('/').filter(Boolean)) {
        path = `${path === '/' ? '' : path}/${segment}`;
        chain.push(remoteNodeId(remote.projectId, path));
      }
      return chain;
    }
  }
  const chain = [id];
  let parent = entries.find((e) => e.id === id)?.parentId;
  while (parent) {
    chain.unshift(parent);
    parent = entries.find((e) => e.id === parent)?.parentId;
  }
  return chain;
}

export const personalLibraryId = 'library:personal';

export type PendingCreate = { parentId: string | null; kind: 'file' | 'folder' };

type Store = {
  clipboard: { ids: string[]; cut: boolean } | null;
  pendingCreate: PendingCreate | null;
  startCreate: (pending: PendingCreate) => void;
  cancelCreate: () => void;
  // null 表示收起搜索框，空字符串表示已展开、尚未输入。
  query: string | null;
  setQuery: (query: string | null) => void;
  expanded: string[];
  expand: (id: string, open: boolean) => void;
  reveal: (chain: string[]) => void;
  collapseAll: () => void;
  selected: string | null;
  select: (id: string | null) => void;
  openProjects: string[];
  toggleProject: (id: string, open?: boolean) => void;
  fullSessionLists: string[];
  toggleFullSessionList: (id: string) => void;
  collapsedSections: string[];
  toggleSection: (id: string) => void;
};

export const useTreeState = create<Store>((set) => ({
  clipboard: null,
  pendingCreate: null,
  // 目标文件夹要展开，输入行才看得见。
  startCreate: (pending) =>
    set((s) => ({
      pendingCreate: pending,
      expanded: pending.parentId ? [...new Set([...s.expanded, pending.parentId])] : s.expanded,
    })),
  cancelCreate: () => set({ pendingCreate: null }),
  query: null,
  setQuery: (query) => set({ query }),
  expanded: [personalLibraryId],
  expand: (id, open) =>
    set((s) => ({
      expanded: open
        ? [...new Set([...s.expanded, id])]
        : s.expanded.filter((value) => value !== id),
    })),
  reveal: (chain) =>
    set((s) => ({
      expanded: [...new Set([...s.expanded, personalLibraryId, ...chain])],
      selected: chain.at(-1) ?? null,
    })),
  collapseAll: () => set({ expanded: [] }),
  selected: null,
  select: (selected) => set({ selected }),
  openProjects: ['general'],
  toggleProject: (id, open) =>
    set((s) => ({
      openProjects:
        (open ?? !s.openProjects.includes(id))
          ? [...new Set([...s.openProjects, id])]
          : s.openProjects.filter((value) => value !== id),
    })),
  fullSessionLists: [],
  toggleFullSessionList: (id) =>
    set((s) => ({
      fullSessionLists: s.fullSessionLists.includes(id)
        ? s.fullSessionLists.filter((value) => value !== id)
        : [...s.fullSessionLists, id],
    })),
  collapsedSections: [],
  toggleSection: (id) =>
    set((s) => ({
      collapsedSections: s.collapsedSections.includes(id)
        ? s.collapsedSections.filter((value) => value !== id)
        : [...s.collapsedSections, id],
    })),
}));
