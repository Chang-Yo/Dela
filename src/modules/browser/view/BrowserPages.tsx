// 网页常驻层：webview 一离开文档就会重新加载，而标签切换、移动都会重新挂载内容。
// 所以网页统一挂在这里，用 CSS 锚点贴到当前标签留出的位置上。
import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { TabId } from '../../../core/protocol/workbench';
import { cn } from '../../../ui/lib/cn';
import { browserPageId } from '../contract';
import { browserClient } from './client';
import { useBrowserStore, type PageView } from './store';

export const pageAnchor = (tabId: string) => `--${tabId.replaceAll(':', '-')}`;

type PageEvent = Event & {
  isMainFrame?: boolean;
  isInPlace?: boolean;
  url: string;
  title: string;
  favicons: string[];
  httpResponseCode: number;
  errorCode: number;
  errorDescription: string;
  validatedURL: string;
};

const ERR_ABORTED = -3;

function BrowserPage({
  tabId,
  inert,
  onFocus,
}: {
  tabId: TabId;
  inert: boolean;
  onFocus: (tabId: TabId) => void;
}) {
  const [initialUrl] = useState(() => useBrowserStore.getState().pages[tabId]!.url);
  const shown = useBrowserStore(({ live }) => live[tabId]?.visible && live[tabId].error === null);

  const contentsId = useBrowserStore(({ live }) => live[tabId]?.contentsId);
  useEffect(() => {
    if (contentsId)
      void browserClient.syncTab({
        contentsId,
        tab: browserPageId(tabId),
        state: shown ? 'visible' : 'hidden',
      });
  }, [contentsId, tabId, shown]);

  const connect = (element: HTMLWebViewElement) => {
    const view = element as unknown as PageView;
    const { updateLive, updatePage } = useBrowserStore.getState();
    const syncHistory = () =>
      updateLive(tabId, { canGoBack: view.canGoBack(), canGoForward: view.canGoForward() });
    const listeners: Record<string, (event: PageEvent) => void> = {
      focus: () => onFocus(tabId),
      'did-attach': () => updateLive(tabId, { contentsId: view.getWebContentsId() }),
      'dom-ready': () => updateLive(tabId, { zoom: Math.round(view.getZoomFactor() * 100) }),
      'did-start-loading': () => updateLive(tabId, { loading: true }),
      'did-stop-loading': () => updateLive(tabId, { loading: false }),
      'did-start-navigation': (event) => {
        if (event.isMainFrame && !event.isInPlace)
          updateLive(tabId, { error: null, responseCode: null });
      },
      'did-frame-navigate': (event) => {
        if (event.isMainFrame) updateLive(tabId, { responseCode: event.httpResponseCode });
      },
      'did-navigate': (event) => {
        // 刷新或后退到标题相同的页面时，不会再有标题更新事件。
        updateLive(tabId, { favicons: [] });
        updatePage(tabId, { url: event.url, title: view.getTitle() });
        syncHistory();
      },
      'did-navigate-in-page': (event) => {
        if (!event.isMainFrame) return;
        updatePage(tabId, { url: event.url });
        syncHistory();
      },
      'page-title-updated': (event) => updatePage(tabId, { title: event.title }),
      'page-favicon-updated': ({ favicons }) =>
        updateLive(tabId, {
          favicons: favicons
            .filter((url) => /^(https?:\/\/|data:image\/)/i.test(url))
            .map((url) =>
              url.startsWith('data:')
                ? url
                : `dela-resource://browser-icon/${view.getWebContentsId()}?src=${encodeURIComponent(url)}`,
            ),
        }),
      'did-fail-load': (event) => {
        // 被新的跳转或下载取代的加载不算失败。
        if (!event.isMainFrame || event.errorCode === ERR_ABORTED) return;
        updatePage(tabId, { url: event.validatedURL, title: '' });
        updateLive(tabId, { error: event.errorDescription, favicons: [] });
        syncHistory();
      },
      'render-process-gone': () =>
        updateLive(tabId, { error: '网页进程已退出', loading: false, zoom: null }),
    };
    for (const [name, listener] of Object.entries(listeners))
      view.addEventListener(name, listener as EventListener);
    // 切回对话会移除定位锚点。保留最后一次显示的尺寸，否则网页会缩到 300×150，
    // 响应式站点可能切到移动布局，后台读取的内容就和用户刚才看到的不同了。
    const resize = new ResizeObserver(([entry]) => {
      const size = entry?.contentRect;
      if (!size?.width || !size.height || !useBrowserStore.getState().live[tabId]?.visible) return;
      view.style.setProperty('--browser-width', `${size.width}px`);
      view.style.setProperty('--browser-height', `${size.height}px`);
    });
    resize.observe(view);
    updateLive(tabId, { view });
    return () => {
      resize.disconnect();
      updateLive(tabId, { view: null });
      for (const [name, listener] of Object.entries(listeners))
        view.removeEventListener(name, listener as EventListener);
    };
  };

  return (
    <webview
      ref={connect}
      src={initialUrl}
      className={cn('absolute bg-on-media', !shown && 'invisible', inert && 'pointer-events-none')}
      style={{
        positionAnchor: pageAnchor(tabId),
        top: 'anchor(top, 0px)',
        left: 'anchor(left, 0px)',
        width: 'anchor-size(width, var(--browser-width, 100%))',
        height: 'anchor-size(height, var(--browser-height, 100%))',
      }}
    />
  );
}

/** inert：拖放期间网页不能接走事件，否则标签拖不到网页所在的分组上。 */
export function BrowserPages(props: { inert: boolean; onFocus: (tabId: TabId) => void }) {
  const tabs = useBrowserStore(
    useShallow(({ live, pages }) => Object.keys(live).filter((tabId) => pages[tabId])),
  );
  return tabs.map((tabId) => <BrowserPage key={tabId} tabId={tabId as TabId} {...props} />);
}
