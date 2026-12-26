// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { browserTabId } from '../../../../modules/browser/contract';
import { useBrowserStore } from '../../../../modules/browser/view';
import { createDefaultLayout, walkGroups } from '../layout-schema';
import { useWorkbenchLayout } from '../layout-store';
import { purgeRemovedEntries } from '../removed-cleanup';

const projectId = '00000000-0000-4000-8000-000000000001';

beforeEach(() => {
  vi.useFakeTimers();
  useBrowserStore.setState({ pages: {}, live: {} });
  useWorkbenchLayout.setState({
    projectId,
    root: createDefaultLayout().root,
    focus: 'primary',
    ready: true,
  });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it('分屏在新组打开同一地址的独立网页，关闭一个不影响另一个', () => {
  const tab = browserTabId(projectId, 'a');
  const { openTab, splitGroup, closeTab } = useWorkbenchLayout.getState();
  useBrowserStore.getState().navigate(tab, 'https://sjtu.edu.cn/');
  openTab(tab);
  splitGroup('primary', 'vertical');
  const copy = walkGroups(useWorkbenchLayout.getState().root)[1]!.active!;
  expect(copy).not.toBe(tab);
  closeTab(tab, 'primary');
  expect(useBrowserStore.getState().pages).toEqual({
    [copy]: { url: 'https://sjtu.edu.cn/', title: '' },
  });
});

it('项目移除后结束它的网页，包括不在当前布局里的', () => {
  const kept = browserTabId(projectId, 'kept');
  const general = browserTabId(null, 'general');
  const removed = browserTabId('removed', 'a');
  for (const tab of [kept, general, removed])
    useBrowserStore.getState().navigate(tab, 'https://sjtu.edu.cn/');
  useWorkbenchLayout.getState().openTab(kept);
  purgeRemovedEntries(new Set([projectId]));
  expect(walkGroups(useWorkbenchLayout.getState().root)[0]!.tabs).toEqual([kept]);
  expect(Object.keys(useBrowserStore.getState().pages)).toEqual([kept, general]);
});
