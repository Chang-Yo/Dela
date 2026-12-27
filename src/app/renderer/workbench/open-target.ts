import { previewable, useWorkbenchLayout } from './layout-store';
import type { TabId } from '../../../core/protocol/workbench';
import { browserTabId } from '../../../modules/browser/contract';
import { useBrowserStore } from '../../../modules/browser/view';
import { findGroup } from './layout-schema';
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
