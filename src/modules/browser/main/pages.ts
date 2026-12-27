import { session, type Session, type WebContents } from 'electron';
import { emit } from '../../../core/ports';
import { getKeybindingOverrides } from '../../settings';
import { matchShortcut, mergeKeybindings } from '../../settings/contract';
import { attachContextMenu, registerPreviewHost } from '../../workspace';
import { browserContract } from '../contract';

const BROWSER_PARTITION = 'persist:dela-browser';

export function browserSession(): Session {
  return session.fromPartition(BROWSER_PARTITION);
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
