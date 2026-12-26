import { session, type Session, type WebContents } from 'electron';
import { emit } from '../../../core/ports';
import { getKeybindingOverrides } from '../../settings';
import { matchShortcut, mergeKeybindings } from '../../settings/contract';
import { attachContextMenu } from '../../workspace';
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

  host.on('will-attach-webview', (_event, preferences) => {
    delete preferences.preload;
    Object.assign(preferences, {
      partition: BROWSER_PARTITION,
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
        !matchShortcut(bindings, key, 'workbench', platform)
      )
        return;
      event.preventDefault();
      emit(browserContract, 'shortcut', key);
    });
  });
}
