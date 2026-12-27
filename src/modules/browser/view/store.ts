// 网页标签的状态：地址与标题随布局跨重启保留，其余只在本次运行有效。
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { browserPageId, browserTabProject } from '../contract';
import { browserClient } from './client';

/** 只声明用到的 webview 接口：引入 electron 类型会把 Node 全局带进界面代码。 */
export interface PageView extends HTMLElement {
  loadURL(url: string): Promise<void>;
  reload(): void;
  stop(): void;
  goBack(): void;
  goForward(): void;
  canGoBack(): boolean;
  canGoForward(): boolean;
  getTitle(): string;
  getWebContentsId(): number;
  sendInputEvent(event: {
    type: 'mouseWheel';
    x: number;
    y: number;
    deltaX: number;
    deltaY: number;
  }): Promise<void>;
  getZoomFactor(): number;
  setZoomFactor(factor: number): void;
  findInPage(text: string, options: { forward: boolean; findNext: boolean }): number;
  stopFindInPage(action: 'clearSelection'): void;
}

interface BrowserPage {
  url: string;
  title: string;
}

interface LivePage {
  view: PageView | null;
  contentsId: number | null;
  favicons: string[];
  /** 标签不在屏幕上时网页继续保留现场，直到标签关闭。 */
  visible: boolean;
  loading: boolean;
  zoom: number | null;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string | null;
  responseCode: number | null;
}

interface BrowserStore {
  pages: Record<string, BrowserPage>;
  live: Record<string, LivePage>;
  navigate(tabId: string, url: string): void;
  duplicate(tabId: string, copyId: string): void;
  setVisible(tabId: string, visible: boolean): void;
  updatePage(tabId: string, patch: Partial<BrowserPage>): void;
  updateLive(tabId: string, patch: Partial<LivePage>): void;
  close(tabId: string): Promise<void>;
  closeRemovedProjects(liveIds: Set<string>): void;
}

const idle: LivePage = {
  view: null,
  contentsId: null,
  favicons: [],
  visible: false,
  loading: false,
  zoom: null,
  canGoBack: false,
  canGoForward: false,
  error: null,
  responseCode: null,
};

export const useBrowserStore = create<BrowserStore>()(
  persist(
    (set, get) => ({
      pages: {},
      live: {},

      navigate: (tabId, url) => {
        set((state) => ({ pages: { ...state.pages, [tabId]: { url, title: '' } } }));
        // 加载失败由网页自己的 did-fail-load 事件呈现。
        void get()
          .live[tabId]?.view?.loadURL(url)
          .catch(() => {});
      },

      duplicate: (tabId, copyId) => {
        const page = get().pages[tabId];
        if (page) set((state) => ({ pages: { ...state.pages, [copyId]: page } }));
      },

      setVisible: (tabId, visible) =>
        set((state) => {
          const page = state.live[tabId] ?? (visible ? idle : null);
          return page ? { live: { ...state.live, [tabId]: { ...page, visible } } } : state;
        }),

      updatePage: (tabId, patch) =>
        set((state) => {
          const page = state.pages[tabId];
          return page ? { pages: { ...state.pages, [tabId]: { ...page, ...patch } } } : state;
        }),

      updateLive: (tabId, patch) =>
        set((state) => {
          const page = state.live[tabId];
          return page ? { live: { ...state.live, [tabId]: { ...page, ...patch } } } : state;
        }),

      close: async (tabId) => {
        const contentsId = get().live[tabId]?.contentsId;
        if (contentsId) {
          // 先从界面和 AI 的标签列表移除，再让网页报告登录后新写入的本地数据。
          get().updateLive(tabId, { visible: false, contentsId: null });
          await browserClient
            .syncTab({ contentsId, tab: browserPageId(tabId), state: 'closed' })
            .catch(() => {});
        }
        set((state) => {
          const pages = { ...state.pages };
          const live = { ...state.live };
          delete pages[tabId];
          delete live[tabId];
          return { pages, live };
        });
      },

      closeRemovedProjects: (liveIds) => {
        for (const tabId of Object.keys({ ...get().pages, ...get().live })) {
          const project = browserTabProject(tabId);
          if (project !== null && !liveIds.has(project)) void get().close(tabId);
        }
      },
    }),
    { name: 'dela.browser.pages', version: 1, partialize: ({ pages }) => ({ pages }) },
  ),
);

export function browserTabTitle(tabId: string, pages: BrowserStore['pages']): string {
  const page = pages[tabId];
  return page?.title || page?.url || '新标签页';
}
