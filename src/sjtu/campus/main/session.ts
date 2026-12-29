import {
  app,
  BrowserWindow,
  net,
  safeStorage,
  session,
  type Cookie,
  type Session,
  type WebContents,
} from 'electron';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { hasCredential, readCredential, removeCredential } from '../../../core/data/credentials';
import { attachContextMenu } from '../../../modules/workspace';
import type { CampusLoginResult } from '../contract';
import {
  CampusAuthError,
  readCampusCookies,
  writeCampusCookies,
  updateCampusCookie,
} from './cookies';

export { CampusAuthError } from './cookies';

const CAMPUS_PARTITION = 'persist:dela-campus';
let ready: Promise<Session> | undefined;
let persistenceError: Error | undefined;
let importedCookies: string | null | undefined;
let importingCookies: Promise<void> | undefined;

function snapshotPath(): string {
  return join(app.getPath('userData'), 'campus-session.bin');
}

function campusCookie(cookie: Cookie): boolean {
  const domain = cookie.domain?.replace(/^\./, '') ?? '';
  return domain === 'sjtu.edu.cn' || domain.endsWith('.sjtu.edu.cn');
}

export function needsCampusMigration(): boolean {
  return !hasCredential('campus-cookies') || existsSync(snapshotPath());
}

export function getCampusSession(): Promise<Session> {
  ready ??= (async () => {
    const campus = session.fromPartition(CAMPUS_PARTITION);
    const path = snapshotPath();
    const jar = readCampusCookies();
    if (readCredential('campus-cookies') === null) {
      if (existsSync(path)) {
        if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统不支持校园会话解密');
        const saved = JSON.parse(safeStorage.decryptString(readFileSync(path))) as Cookie[];
        for (const cookie of saved) updateCampusCookie(jar, cookie);
      }
      for (const cookie of await campus.cookies.get({})) updateCampusCookie(jar, cookie);
      writeCampusCookies(jar);
    }
    await importCampusCookies(campus);
    if (existsSync(path)) renameSync(path, `${path}.migrated-${Date.now()}`);
    campus.cookies.on('changed', (_event, cookie, _cause, removed) => {
      if (importingCookies || !campusCookie(cookie)) return;
      try {
        const current = readCampusCookies();
        updateCampusCookie(current, cookie, removed);
        writeCampusCookies(current);
        importedCookies = readCredential('campus-cookies');
        persistenceError = undefined;
      } catch {
        persistenceError = new Error('校园登录会话保存失败，请检查本机存储后重新登录');
      }
    });
    return campus;
  })();
  return ready.then(async (campus) => {
    await importCampusCookies(campus);
    return campus;
  });
}

function importCampusCookies(campus: Session): Promise<void> {
  importingCookies ??= (async () => {
    const saved = readCredential('campus-cookies');
    if (saved === importedCookies) return;
    const jar = readCampusCookies();
    for (const cookie of await campus.cookies.get({})) {
      if (!campusCookie(cookie)) continue;
      await campus.cookies.remove(
        `http${cookie.secure ? 's' : ''}://${cookie.domain!.replace(/^\./, '')}${cookie.path || '/'}`,
        cookie.name,
      );
    }
    for (const cookie of await jar.store.getAllCookies()) {
      const expiry = cookie.expiryTime() ?? Infinity;
      const expires = Number.isFinite(expiry) ? expiry / 1000 : undefined;
      if (expires !== undefined && expires <= Date.now() / 1000) continue;
      await campus.cookies.set({
        url: `http${cookie.secure ? 's' : ''}://${cookie.domain}${cookie.path || '/'}`,
        name: cookie.key!,
        value: cookie.value!,
        domain: cookie.hostOnly ? undefined : (cookie.domain ?? undefined),
        path: cookie.path ?? undefined,
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        expirationDate: expires,
        sameSite:
          cookie.sameSite === 'none'
            ? 'no_restriction'
            : cookie.sameSite === 'strict' || cookie.sameSite === 'lax'
              ? cookie.sameSite
              : 'unspecified',
      });
    }
    importedCookies = saved;
  })().finally(() => {
    importingCookies = undefined;
  });
  return importingCookies;
}

export async function flushCampusSession(): Promise<void> {
  const campus = await getCampusSession();
  await campus.cookies.flushStore();
  campus.flushStorageData();
  if (persistenceError) throw persistenceError;
}

export async function hasCampusCookies(): Promise<boolean> {
  const campus = await getCampusSession();
  return (await campus.cookies.get({})).some(campusCookie);
}

export async function clearCampusSession(): Promise<void> {
  const campus = await getCampusSession();
  await campus.clearData({ dataTypes: ['cookies'] });
  await campus.cookies.flushStore();
  removeCredential('campus-cookies');
  importedCookies = null;
  persistenceError = undefined;
}

export interface CampusRequestOptions {
  service: string;
  loginError: string;
  /** 接口另用此状态码表示未登录（交大视频身份接口返回 500，教学信息服务网返回 901）。 */
  loginStatus?: number;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
}

// 直接读取 Chromium 响应，避免非标准状态码触发未捕获的异常。临时故障由调用方决定是否重试。
export function campusRequest(
  campus: Session,
  url: string,
  options: CampusRequestOptions,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = net.request({
      url,
      method: options.method ?? 'GET',
      session: campus,
      useSessionCookies: true,
      redirect: 'manual',
    });
    let settled = false;
    const fail = (error: Error, transient = false) => {
      if (settled) return;
      settled = true;
      if (transient) error.cause = 'transient';
      clearTimeout(timer);
      reject(error);
      request.abort();
    };
    const timer = setTimeout(
      () => fail(new Error(`${options.service}请求超时，请稍后重试`), true),
      15000,
    );
    request.on('error', () => fail(new Error(`无法连接${options.service}，请检查网络`), true));
    request.on('redirect', () => fail(new CampusAuthError(options.loginError)));
    request.on('response', (response) => {
      const status = response.statusCode;
      if (
        status === 401 ||
        status === 403 ||
        status === options.loginStatus ||
        (status >= 300 && status < 400)
      ) {
        fail(new CampusAuthError(options.loginError));
        return;
      }
      if (!Number.isInteger(status) || status < 200 || status > 599) {
        fail(new Error(`${options.service}返回了无效状态，请稍后重试或重新登录`));
        return;
      }
      if (status !== 200) {
        fail(
          new Error(`${options.service}接口返回 ${status}`),
          [408, 500, 502, 503, 504].includes(status),
        );
        return;
      }
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      const interrupted = () => fail(new Error(`${options.service}响应中断，请稍后重试`), true);
      response.on('error', interrupted);
      response.on('aborted', interrupted);
      response.on('end', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
    });
    for (const [name, value] of Object.entries(options.headers ?? {}))
      request.setHeader(name, value);
    request.end(options.body);
  });
}

export interface CampusLoginOptions {
  readonly sender: WebContents;
  readonly title: string;
  readonly url: string;
  readonly reached: (url: string) => boolean;
  readonly probe: () => Promise<void>;
  /** 课堂视频的入口页就在目标域，首次探测失败时需等待异步登录完成。 */
  readonly retryProbe?: boolean;
  /** 登录过程中的每次页面跳转都会通知调用方（交大视频用它捕获取自跳转地址的凭据）。 */
  readonly observe?: (url: string) => void;
}

export function createCampusLoginWindow(sender: WebContents, title: string): BrowserWindow {
  const parent = BrowserWindow.fromWebContents(sender) ?? undefined;
  const window = new BrowserWindow({
    width: 920,
    height: 720,
    minWidth: 680,
    minHeight: 520,
    parent,
    // Mac sheet 没有原生关闭按钮，登录页需要可直接取消的普通子窗口。
    modal: process.platform !== 'darwin' && parent !== undefined,
    autoHideMenuBar: true,
    title,
    webPreferences: {
      partition: CAMPUS_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  attachContextMenu(window.webContents);
  if (process.platform === 'darwin') {
    window.webContents.on('before-input-event', (event, input) => {
      if (
        input.type === 'keyDown' &&
        !input.isComposing &&
        !input.control &&
        !input.alt &&
        !input.shift &&
        (input.key === 'Escape' || (input.meta && input.key.toLowerCase() === 'w'))
      ) {
        event.preventDefault();
        window.close();
      }
    });
  }
  return window;
}

const loginWindows = new Map<
  string,
  { window: BrowserWindow; result: Promise<CampusLoginResult> }
>();

export async function openCampusLoginWindow(
  options: CampusLoginOptions,
): Promise<CampusLoginResult> {
  await getCampusSession();
  const key = `${options.sender.id}:${options.url}`;
  const existing = loginWindows.get(key);
  if (existing && !existing.window.isDestroyed()) {
    if (existing.window.isMinimized()) existing.window.restore();
    existing.window.show();
    existing.window.focus();
    return existing.result;
  }
  const loginWindow = createCampusLoginWindow(options.sender, options.title);
  const result = new Promise<CampusLoginResult>((resolve) => {
    let completed = false;
    let retryTimer: ReturnType<typeof setInterval> | undefined;
    const finish = (result: CampusLoginResult) => {
      if (completed) return;
      completed = true;
      clearInterval(retryTimer);
      resolve(result);
      if (!loginWindow.isDestroyed()) loginWindow.close();
    };
    let checking = false;
    let currentUrl = '';
    const checkNavigation = async (url: string) => {
      currentUrl = url;
      options.observe?.(url);
      if (options.reached(url) && !checking && !completed) {
        checking = true;
        try {
          await options.probe();
          finish({ ok: true });
        } catch (error) {
          if (options.retryProbe) {
            checking = false;
            return;
          }
          finish({ ok: false, error: error instanceof Error ? error.message : String(error) });
        }
      }
    };
    loginWindow.webContents.on('did-navigate', (_event, url) => void checkNavigation(url));
    if (options.retryProbe) {
      loginWindow.webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
        if (isMainFrame) void checkNavigation(url);
      });
      // SPA 可能通过异步请求完成登录而不导航。串行探测，窗口关闭即停止。
      retryTimer = setInterval(() => void checkNavigation(currentUrl), 1000);
    }
    loginWindow.on('closed', () => {
      if (loginWindows.get(key)?.window === loginWindow) loginWindows.delete(key);
      clearInterval(retryTimer);
      if (!completed) {
        completed = true;
        resolve({ ok: false, error: '未完成登录' });
      }
    });
    void loginWindow.loadURL(options.url).catch((error: unknown) => {
      finish({ ok: false, error: error instanceof Error ? error.message : String(error) });
    });
  });
  loginWindows.set(key, { window: loginWindow, result });
  return result;
}

const HIDDEN_LOGIN_PROBES = 30;

/** 目标站点可能在页面脚本第一次请求时才下发会话，后台登录以探测结果为准。 */
export async function hiddenCampusLogin(
  url: string,
  probe: () => Promise<void>,
  observe?: (url: string) => void,
): Promise<void> {
  await getCampusSession();
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      partition: CAMPUS_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (observe) {
    window.webContents.on('did-navigate', (_event, target) => observe(target));
    window.webContents.on('did-navigate-in-page', (_event, target, isMainFrame) => {
      if (isMainFrame) observe(target);
    });
  }
  try {
    let failure: unknown;
    window.loadURL(url).catch((error: unknown) => (failure = error));
    for (let attempt = 1; ; attempt++) {
      await delay(1000);
      if (failure) throw failure;
      try {
        await probe();
        return;
      } catch (error) {
        if (attempt >= HIDDEN_LOGIN_PROBES) throw new Error('登录超时', { cause: error });
      }
    }
  } finally {
    window.destroy();
  }
}
