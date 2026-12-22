// 项目移除后的工作台清场：资料树移除与删除连接级联两条路径共用。
import { canRestoreTab } from '../../bootstrap/views';
import { useNavigationStore } from '../navigation/view';
import { useWorkbenchLayout } from './layout-store';
import { walkGroups } from '@dela-agent/workbench/layout-schema';
import type { TabId } from '@dela-agent/workbench/layout';
import { parseRemoteNodeId } from '../../modules/workspace/contract';
import { parseTerminalTabId } from '../../modules/terminal/contract';

export function purgeRemovedEntries(liveIds: Set<string>): void {
  const layout = useWorkbenchLayout.getState();
  const keep = (tabId: TabId) => {
    const key = tabId.slice(tabId.indexOf(':') + 1);
    if (tabId.startsWith('terminal:')) {
      const terminal = parseTerminalTabId(tabId);
      return terminal !== null && liveIds.has(terminal.projectId);
    }
    if (tabId.startsWith('document:')) {
      const remote = parseRemoteNodeId(key);
      if (remote) return liveIds.has(remote.projectId);
      if (/^(?:[a-z]:[\\/]|\\\\|\/)/i.test(key)) return true;
    }
    if (tabId.startsWith('document:source:')) return canRestoreTab(tabId);
    return tabId.startsWith('chat:') || liveIds.has(key);
  };
  for (const group of walkGroups(layout.root))
    for (const tab of group.tabs) if (!keep(tab)) layout.closeTab(tab, group.id);
  const navigation = useNavigationStore.getState();
  if (navigation.projectId !== null && !liveIds.has(navigation.projectId)) {
    // 不在工作台时不硬切视图，只清指针；返回工作台时自然落回通用池。
    if (navigation.view === 'workbench') navigation.openProject('');
    else useNavigationStore.setState({ projectId: null });
  }
  const deadRoute = (route: { projectId: string | null }) =>
    route.projectId !== null && !liveIds.has(route.projectId);
  useNavigationStore.setState((state) => ({
    backStack: state.backStack.filter((route) => !deadRoute(route)),
    forwardStack: state.forwardStack.filter((route) => !deadRoute(route)),
  }));
}
