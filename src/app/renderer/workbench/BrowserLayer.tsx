// 网页标签的外壳接线：常驻层放在各视图之外，离开工作台再回来时网页保持原样。
import { useEffect, useState } from 'react';
import { browserTabId } from '../../../modules/browser/contract';
import { BrowserPages, onBrowserEvent, useBrowserStore } from '../../../modules/browser/view';
import { walkGroups } from './layout-schema';
import { useWorkbenchLayout } from './layout-store';

export function BrowserLayer() {
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const start = () => setDragging(true);
    const finish = () => setDragging(false);
    window.addEventListener('dragstart', start, true);
    window.addEventListener('dragend', finish, true);
    window.addEventListener('drop', finish, true);
    return () => {
      window.removeEventListener('dragstart', start, true);
      window.removeEventListener('dragend', finish, true);
      window.removeEventListener('drop', finish, true);
    };
  }, []);

  useEffect(
    () =>
      onBrowserEvent('openPage', (url) => {
        const { projectId, openTab } = useWorkbenchLayout.getState();
        const tab = browserTabId(projectId, crypto.randomUUID());
        useBrowserStore.getState().navigate(tab, url);
        openTab(tab);
      }),
    [],
  );

  // 网页里的按键不会冒泡到应用：在当前标签上重放，沿用工作台与全局原有的快捷键处理。
  useEffect(
    () =>
      onBrowserEvent('shortcut', (key) => {
        document
          .getElementById(`tabpanel-${useWorkbenchLayout.getState().focus}`)
          ?.dispatchEvent(
            new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }),
          );
      }),
    [],
  );

  return (
    <BrowserPages
      inert={dragging}
      onFocus={(tabId) => {
        const { root, focusGroup } = useWorkbenchLayout.getState();
        const group = walkGroups(root).find((node) => node.active === tabId);
        if (group) focusGroup(group.id);
      }}
    />
  );
}
