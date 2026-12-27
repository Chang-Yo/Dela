import { previewable, useWorkbenchLayout } from './layout-store';
import type { TabId } from '../../../core/protocol/workbench';
import { browserPageId, browserTabId, webSource } from '../../../modules/browser/contract';
import { useBrowserStore } from '../../../modules/browser/view';
import { parseDocumentTabId } from '../../../modules/document/view';
import { findGroup } from './layout-schema';
import { getCurrentTabDrag, hasTabDrag } from './tab-dnd';

// 只认本窗口实际在拖动的标签，不从外部拖放的文本推断文件或网址。
export function draggedTabReference(data: DataTransfer) {
  const tabId = getCurrentTabDrag()?.tabId;
  if (!tabId || !hasTabDrag(data)) return null;
  if (tabId.startsWith('browser:')) {
    const page = useBrowserStore.getState().pages[tabId];
    const source = page && webSource('web-page', browserPageId(tabId), page.url, page.title);
    return source ? { web: { source, quote: source.title, comment: '' } } : null;
  }
  const target = parseDocumentTabId(tabId);
  return target && 'entryId' in target ? target : null;
}

export function openTarget(tabId: TabId, options: { aside?: boolean } = {}): void {
  useWorkbenchLayout.getState().openTab(tabId, undefined, {
    preview: previewable(tabId),
    aside: options.aside,
  });
}

export function openBrowserTab(url: string, options?: { aside?: boolean }): void {
  const tab = browserTabId(useWorkbenchLayout.getState().projectId, crypto.randomUUID());
  openTarget(tab, options);
  const { root, focus } = useWorkbenchLayout.getState();
  if (findGroup(root, focus)?.active === tab) useBrowserStore.getState().navigate(tab, url);
}
