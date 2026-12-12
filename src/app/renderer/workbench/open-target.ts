import { previewable, useWorkbenchLayout } from './layout-store';
import type { TabId } from '../../../core/protocol/workbench';

export function openTarget(tabId: TabId, options: { aside?: boolean } = {}): void {
  useWorkbenchLayout.getState().openTab(tabId, undefined, {
    preview: previewable(tabId),
    aside: options.aside,
  });
}
