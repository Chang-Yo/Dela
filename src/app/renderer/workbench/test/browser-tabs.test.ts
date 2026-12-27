// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { browserTabId } from '../../../../modules/browser/contract';
import { useBrowserStore } from '../../../../modules/browser/view';
import { createDefaultLayout, walkGroups } from '../layout-schema';
import { useWorkbenchLayout } from '../layout-store';
import { purgeRemovedEntries } from '../removed-cleanup';
import { registry } from '../registry';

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
  vi.unstubAllGlobals();
});

it('网页图标失败时依次尝试候选，耗尽后回退，网站更新时重新显示', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const tab = browserTabId(projectId, 'icons');
  const { setVisible, updateLive } = useBrowserStore.getState();
  setVisible(tab, true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const icon = () => host.querySelector('img');
  const first = 'https://example.com/missing.png';
  const next = 'https://example.com/icon.ico';
  updateLive(tab, { favicons: [first, next] });
  await act(async () => root.render(createElement(registry.browser.icon, { tabId: tab })));
  expect(icon()?.src).toEqual(first);
  act(() => {
    icon()!.dispatchEvent(new Event('error'));
  });
  expect(icon()?.src).toEqual(next);
  act(() => {
    icon()!.dispatchEvent(new Event('error'));
  });
  expect(icon()).toBeNull();
  expect(host.querySelector('svg')).not.toBeNull();
  act(() => updateLive(tab, { favicons: [next] }));
  expect(icon()?.src).toEqual(next);
  await act(async () => root.unmount());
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
