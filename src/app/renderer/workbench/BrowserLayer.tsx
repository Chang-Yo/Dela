// 网页标签的外壳接线：常驻层放在各视图之外，离开工作台再回来时网页保持原样。
import { useEffect, useState } from 'react';
import { BrowserPages, onBrowserEvent, useBrowserStore } from '../../../modules/browser/view';
import { walkGroups } from './layout-schema';
import { useWorkbenchLayout } from './layout-store';
import { openBrowserTab } from './open-target';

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

  useEffect(() => onBrowserEvent('openPage', openBrowserTab), []);

  // 网页焦点事件可能晚于按键，用实际发出按键的页面定位分栏。
  useEffect(
    () =>
      onBrowserEvent('shortcut', ({ contentsId, key }) => {
        const { root, focusGroup } = useWorkbenchLayout.getState();
        const { live } = useBrowserStore.getState();
        const group = walkGroups(root).find(
          ({ active }) => active && live[active]?.visible && live[active].contentsId === contentsId,
        );
        if (!group) return;
        focusGroup(group.id);
        document
          .getElementById(`tabpanel-${group.id}`)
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
