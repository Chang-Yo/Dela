import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import { useStore, type StoreApi } from 'zustand';
import type { Store } from './layout-store';
import type { GroupNode, TabId } from './layout';

export interface WorkbenchProps {
  layout: StoreApi<Store>;
  titleOf: (tab: TabId) => string;
  iconOf?: (tab: TabId) => ComponentType<{ className?: string; tabId?: TabId }>;
  renderTab: (props: { tabId: TabId; groupId: string }) => ReactNode;
  empty: (group: GroupNode) => ReactNode;
  groupMenu?: (group: GroupNode) => ReactNode;
  explorerHidden?: boolean;
  files?: ReadonlyMap<
    TabId,
    { path: string; relativePath: string | null; revealId: string | null }
  >;
  revealInFolder?: (id: string) => void;
  drop?: {
    accepts: (
      data: DataTransfer,
      target: HTMLElement,
      active: TabId | null,
      inside: boolean,
    ) => boolean;
    open: (data: DataTransfer, groupId: string) => void;
  };
}
export const WorkbenchContext = createContext<WorkbenchProps | null>(null);
export function useWorkbench() {
  const value = useContext(WorkbenchContext);
  if (!value) throw new Error('缺少工作台');
  return value;
}
export function useWorkbenchLayout<T>(pick: (state: Store) => T): T {
  return useStore(useWorkbench().layout, pick);
}
