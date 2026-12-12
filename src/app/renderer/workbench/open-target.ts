// 文件在所有工作台中统一预览；会话、终端、审阅直接保留。
import { findGroup, walkGroups } from './layout-schema';
import { previewable, useWorkbenchLayout } from './layout-store';
import type { TabId } from '../../../core/protocol/workbench';

function groupRightOfFocus(): string | null {
  const { root, focus } = useWorkbenchLayout.getState();
  const groups = walkGroups(root);
  const index = groups.findIndex((group) => group.id === focus);
  return groups[index + 1]?.id ?? null;
}

export function openTarget(tabId: TabId, options: { aside?: boolean } = {}): void {
  const store = useWorkbenchLayout.getState();
  const preview = previewable(tabId);
  if (!options.aside) {
    store.openTab(tabId, undefined, { preview });
    return;
  }
  // 会话、终端、审阅是单例的工作现场：已在某组打开就聚焦那里，不在旁边再开一份。
  // 文件允许在旁边开第二份视图（对照同一文件的两处），这是 aside 的本意。
  if (!previewable(tabId) && walkGroups(store.root).some((group) => group.tabs.includes(tabId))) {
    store.openTab(tabId);
    return;
  }
  let target = groupRightOfFocus();
  if (!target && store.ready) {
    const focus = findGroup(store.root, store.focus);
    // 空组不能分屏（splitGroup 要求有活动标签）：直接落进去，它本身就是空出来的位置。
    if (focus?.active) {
      store.splitGroup(focus.id, 'vertical', true);
      target = useWorkbenchLayout.getState().focus;
    }
  }
  useWorkbenchLayout.getState().openTab(tabId, target ?? undefined, { preview });
}
