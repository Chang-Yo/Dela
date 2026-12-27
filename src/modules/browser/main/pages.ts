import { randomUUID } from 'node:crypto';
import { webContents, type WebContents } from 'electron';
import { emit, hostPorts } from '../../../core/ports';
import { browserTextSchema, type BrowserReadInput } from '../../../core/protocol/agent';
import type { Handlers } from '../../../core/protocol/contract';
import { getKeybindingOverrides } from '../../settings';
import { matchShortcut, mergeKeybindings } from '../../settings/contract';
import { attachContextMenu, registerPreviewHost } from '../../workspace';
import { browserContract, pageElement, webSource } from '../contract';
import elementScript from '../page-element.js?raw';
import { BROWSER_PARTITION, browserSession, observeSiteStorage } from './site-data';

// 0 属于网站脚本，999 属于 Electron。独立环境中的节点引用随原文档销毁。
const ELEMENT_WORLD = 1001;
const tabState = Symbol('browserTab');
type BrowserPage = WebContents & {
  [tabState]?: { tab: string; visible: boolean; lastShownAt?: string };
};

function browserPage(contentsId: number): BrowserPage | null {
  const page = webContents.fromId(contentsId);
  if (
    !page ||
    page.getType() !== 'webview' ||
    page.session !== browserSession() ||
    !page.hostWebContents ||
    page.hostWebContents !== hostPorts().workspaceClient()
  )
    return null;
  return page;
}

// 状态跟随真实的网页实例销毁，无需另存一份标签列表。
export const syncTab: Handlers<typeof browserContract>['syncTab'] = ({
  contentsId,
  tab,
  state,
}) => {
  const page = browserPage(contentsId);
  if (!page) return;
  if (state === 'closed') {
    delete page[tabState];
    return observeSiteStorage(page);
  }
  const visible = state === 'visible';
  page[tabState] = {
    tab,
    visible,
    lastShownAt: visible ? new Date().toISOString() : page[tabState]?.lastShownAt,
  };
};

async function inspect(
  page: WebContents,
  action:
    | { x: number; y: number; token?: string }
    | { read: true; element?: string; offset: number; viewport: boolean },
) {
  const code = `{ const inspect = globalThis[Symbol.for("dela.inspectPage")] ??= ${elementScript}\n inspect(${JSON.stringify(action)}) }`;
  const result: unknown = await page.executeJavaScriptInIsolatedWorld(ELEMENT_WORLD, [{ code }]);
  return result;
}

export const inspectElement: Handlers<typeof browserContract>['inspectElement'] = async ({
  contentsId,
  x,
  y,
  select,
}) => {
  const page = browserPage(contentsId);
  const tab = page?.[tabState]?.tab;
  if (!page || !tab) return null;
  const url = page.getURL();
  const token = select ? randomUUID() : undefined;
  const box = pageElement.safeParse(await inspect(page, { x, y, token })).data;
  if (!box || page.isDestroyed() || page.getURL() !== url) return null;
  if (!token) return box;
  const source = webSource('web-element', tab, url, page.getTitle());
  return source && { ...box, source: { ...source, element: token } };
};

export async function readBrowser({
  tab,
  element,
  offset = 0,
  viewport = false,
}: BrowserReadInput) {
  const tabs = webContents.getAllWebContents().flatMap((page: BrowserPage) => {
    const state = page[tabState];
    if (!state || (tab && state.tab !== tab)) return [];
    const address = page.getURL();
    const source = webSource('web-page', state.tab, address, page.getTitle());
    if (!source) return [];
    const info = {
      ...state,
      title: source.title,
      url: source.url,
      loading: page.isLoadingMainFrame(),
    };
    return [{ page, address, info }];
  });
  if (!tab) {
    const list = tabs.map(({ info }) => info);
    list.sort((a, b) => (b.lastShownAt ?? '').localeCompare(a.lastShownAt ?? ''));
    return { tabs: list };
  }
  if (!tabs.length) throw new Error('找不到原网页标签。可用 browser_read({}) 查看已打开的标签。');
  const { page, address, info } = tabs[0]!;
  if (info.loading) throw new Error('网页正在加载，请稍后重新读取。');
  const value = await inspect(page, { read: true, element, offset, viewport }).catch(
    () => undefined,
  );
  if (page.isDestroyed() || page.getURL() !== address || page.isLoadingMainFrame())
    throw new Error('读取时网页已关闭或跳转，请重新确认标签。');
  if (value === null && element)
    throw new Error('原选区已失效。可只传 tab 读取当前页面，核对是否仍是原来的内容。');
  const result = browserTextSchema.safeParse(value).data;
  if (!result) throw new Error('无法读取当前网页。');
  return { ...info, element, viewport, readAt: new Date().toISOString(), ...result };
}

/** 与 Chromium 判定“用户刚操作过”的时限一致。 */
const USER_ACTIVATION_MS = 5000;

const allowsPermission = (permission: string) =>
  permission === 'fullscreen' || permission === 'clipboard-sanitized-write';

/** 网页内容不可信：隔离与权限只在这里决定，不采信界面写在 webview 上的属性。 */
export function attachBrowserPages(host: WebContents): void {
  const pages = browserSession();
  pages.setPermissionRequestHandler((_page, permission, callback) =>
    callback(allowsPermission(permission)),
  );
  pages.setPermissionCheckHandler((_page, permission) => allowsPermission(permission));

  // 标签栏属于主窗口，直接加载站点图标会绕过网页代理。只接受当前标签声明的候选图标。
  const icons = new Map<number, string[]>();
  registerPreviewHost('browser-icon', async (request, url) => {
    const src = url.searchParams.get('src');
    const target = src && URL.parse(src);
    if (
      !target ||
      !/^https?:$/.test(target.protocol) ||
      target.username ||
      target.password ||
      !icons.get(Number(url.pathname.slice(1)))?.includes(src)
    ) {
      return new Response(null, { status: 404 });
    }
    const response = await pages.fetch(target.href, {
      signal: request.signal,
      credentials: 'omit',
      redirect: 'error',
    });
    const mime = response.headers.get('content-type')?.split(';')[0];
    if (!response.ok || !mime?.startsWith('image/')) {
      await response.body?.cancel();
      return new Response(null, { status: 404 });
    }
    return new Response(response.body, {
      headers: {
        'Content-Type': mime,
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  host.on('will-attach-webview', (_event, preferences) => {
    delete preferences.preload;
    Object.assign(preferences, {
      partition: BROWSER_PARTITION,
      zoomMode: 'isolated',
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      // 不放开时 window.open 与 target=_blank 直接失效，走不到下面的处理。
      disablePopups: false,
    });
  });

  host.on('did-attach-webview', (_event, page) => {
    attachContextMenu(page);
    const id = page.id;
    page.on('did-stop-loading', () => void observeSiteStorage(page));
    page.on('page-favicon-updated', (_event, urls) => icons.set(id, urls));
    page.on('did-navigate', () => icons.delete(id));
    page.once('destroyed', () => icons.delete(id));
    // Electron 没有弹窗拦截，只有用户刚操作过的网页才能开新标签。
    let lastInput = 0;
    page.on('input-event', (_input, { type }) => {
      if (/Down$|^gestureTap$/.test(type)) lastInput = Date.now();
    });
    page.setWindowOpenHandler(({ url }) => {
      if (Date.now() - lastInput < USER_ACTIVATION_MS && /^https?:/i.test(url))
        emit(browserContract, 'openPage', url);
      return { action: 'deny' };
    });
    page.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const key = {
        key: input.key,
        code: input.code,
        ctrlKey: input.control,
        metaKey: input.meta,
        altKey: input.alt,
        shiftKey: input.shift,
        isComposing: input.isComposing,
      };
      const bindings = mergeKeybindings(getKeybindingOverrides());
      const platform = process.platform === 'darwin' ? 'mac' : 'other';
      if (
        !matchShortcut(bindings, key, 'global', platform) &&
        !matchShortcut(bindings, key, 'workbench', platform) &&
        !matchShortcut(bindings, key, 'browser', platform)
      )
        return;
      event.preventDefault();
      emit(browserContract, 'shortcut', { contentsId: page.id, key });
    });
  });
}
