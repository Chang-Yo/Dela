import { randomUUID } from 'node:crypto';
import { BrowserWindow, net, session, type Cookie, type Session } from 'electron';
import { z } from 'zod';
import type { ActiveApp } from '@dela-agent/app-host';
import { digest } from '@dela-agent/sdk/signing';
import {
  readCredential,
  removeCredential,
  writeCredential,
} from '@dela-agent/platform/data/credentials';
import { requireGrant } from './access';

export const httpsUrl = z
  .url({ protocol: /^https$/ })
  .max(32768)
  .refine((value) => {
    const u = new URL(value);
    return !!u.host && !u.username && !u.password && !/[\p{Cc}]/u.test(value);
  });
const login = z.strictObject({
  title: z.string().trim().min(1).max(128),
  url: httpsUrl,
  finish: z.array(httpsUrl).max(16).optional(),
  capture: z
    .array(z.string().regex(/^[\w-]{1,80}$/))
    .max(8)
    .optional(),
  hidden: z.boolean().optional(),
  probe: z.boolean().optional(),
});
const query = z.strictObject({
  url: httpsUrl,
  encoding: z.enum(['utf8', 'base64']).default('utf8'),
  method: z.enum(['GET', 'POST']).default('GET'),
  headers: z
    .record(
      z.string().regex(/^(?:accept|content-type|referer|x-[\w-]+|authorization)$/i),
      z.string().max(16384),
    )
    .optional(),
  body: z
    .string()
    .max(4 * 1024 * 1024)
    .optional(),
  redirect: z.enum(['manual', 'follow']).default('manual'),
});
type Reply = { url: string; status: number; headers: Record<string, string>; body: string };

function cookieURL(cookie: Cookie) {
  return 'https://' + cookie.domain?.replace(/^\./, '') + (cookie.path || '/');
}

/** One temporary Chromium partition per active app. Only matching cookies survive in the credential vault. */
export function appBrowser(
  app: ActiveApp,
  provide: (method: string, input?: unknown) => Promise<unknown>,
) {
  const { manifest } = app;
  let lifetime = new AbortController();
  const origins = manifest.browserOrigins ?? [];
  const credential = 'browser-' + digest(app.publisher + ':' + app.id);
  const allowed = (value: string) => {
    const parsed = httpsUrl.safeParse(value);
    return parsed.success && origins.includes(new URL(parsed.data).origin);
  };
  function check(url: string) {
    requireGrant(app, 'browser.session');
    if (!allowed(url)) throw new Error('登录站点没有在应用清单中声明');
  }
  const matches = (cookie: Cookie) => {
    const domain = cookie.domain?.replace(/^\./, '');
    return (
      !!domain &&
      origins.some((value) => {
        const host = new URL(value).hostname;
        return host === domain || (!cookie.hostOnly && host.endsWith('.' + domain));
      })
    );
  };
  let opening: BrowserWindow | undefined;
  let pending: Promise<Session> | undefined;
  async function create(signal: AbortSignal) {
    signal.throwIfAborted();
    let generation = 0;
    const ses = session.fromPartition('app-' + randomUUID(), { cache: false });
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', (event) => event.preventDefault());
    signal.addEventListener(
      'abort',
      () => {
        generation++;
        opening?.destroy();
        ses.cookies.removeListener('changed', changed);
        void ses.clearStorageData().catch(() => {});
      },
      { once: true },
    );
    const data = readCredential(credential);
    if (data) {
      const cookies = JSON.parse(data) as Cookie[];
      for (const cookie of cookies.filter(matches)) {
        signal.throwIfAborted();
        if (cookie.expirationDate && cookie.expirationDate < Date.now() / 1000) continue;
        await ses.cookies.set({
          url: cookieURL(cookie),
          name: cookie.name,
          value: cookie.value,
          domain: cookie.hostOnly ? undefined : cookie.domain,
          path: cookie.path,
          secure: cookie.secure,
          httpOnly: cookie.httpOnly,
          expirationDate: cookie.expirationDate,
          sameSite: cookie.sameSite,
        });
      }
    }
    async function persist() {
      const at = ++generation;
      const cookies = await ses.cookies.get({});
      if (signal.aborted || generation !== at) return;
      const valid = cookies.filter(matches);
      if (valid.length) writeCredential(credential, JSON.stringify(valid));
      else removeCredential(credential);
    }
    function changed() {
      if (!signal.aborted)
        void persist().catch(() => console.warn('[app]', app.id, '保存登录会话失败'));
    }
    signal.throwIfAborted();
    ses.cookies.on('changed', changed);
    return ses;
  }
  const get = () => {
    requireGrant(app, 'browser.session');
    const current = lifetime;
    return (pending ??= create(AbortSignal.any([app.signal, current.signal])).catch((error) => {
      if (lifetime === current) pending = undefined;
      throw error;
    }));
  };
  function open(ses: Session, options: z.infer<typeof login>) {
    const { url, title, finish, capture, hidden, probe } = options;
    if (opening) {
      opening.focus();
      throw new Error('请先完成已经打开的登录窗口');
    }
    return new Promise<string | null>((resolve, reject) => {
      const label = manifest.name + ' · ' + title;
      const win = new BrowserWindow({
        title: label,
        width: 920,
        height: 740,
        show: !hidden,
        autoHideMenuBar: true,
        webPreferences: {
          session: ses,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          webviewTag: false,
          devTools: false,
        },
      });
      opening = win;
      const wc = win.webContents;
      let settled = false;
      let busy = false;
      function close(value: string | null, error?: Error) {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        clearInterval(timer);
        opening = undefined;
        if (!win.isDestroyed()) win.destroy();
        if (error) reject(error);
        else resolve(value);
      }
      const reached = (address: string) =>
        (finish ?? []).some((prefix) => {
          const target = new URL(address);
          const destination = new URL(prefix);
          return (
            target.origin === destination.origin && target.pathname.startsWith(destination.pathname)
          );
        });
      async function test() {
        if (settled || busy || wc.isDestroyed()) return;
        const address = wc.getURL();
        if (!allowed(address) || (finish?.length && !reached(address))) return;
        if (!probe) {
          if (finish?.length && !capture) close(address);
          return;
        }
        busy = true;
        try {
          if ((await provide('browser.check', { url: address })) === true) close(address);
        } catch {
          /* Wait until authentication finishes or the user closes the window. */
        } finally {
          busy = false;
        }
      }
      const timer = setInterval(() => void test(), 650);
      const timeout = setTimeout(
        () => close(null, new Error('登录超时，请重试')),
        hidden ? 20000 : 110000,
      );
      const navigate = (event: Electron.Event, address: string) => {
        if (!allowed(address)) {
          event.preventDefault();
          close(null, new Error('已阻止跳转到未声明的登录站点'));
        } else if (
          capture?.length &&
          reached(address) &&
          capture.every((key) => new URL(address).searchParams.has(key))
        ) {
          event.preventDefault();
          close(address);
        }
      };
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      wc.on('will-navigate', navigate);
      wc.on('will-redirect', (event, address, _inPlace, mainFrame) => {
        if (mainFrame) navigate(event, address);
      });
      wc.on('did-navigate', () => void test());
      wc.on('page-title-updated', (event) => event.preventDefault());
      win.once('closed', () => close(null));
      void win.loadURL(url).catch(() => {
        if (!settled) close(null, new Error('无法打开登录页面'));
      });
    });
  }
  function request(ses: Session, args: z.infer<typeof query>): Promise<Reply> {
    const signal = AbortSignal.any([app.signal, lifetime.signal]);
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const req = net.request({
        url: args.url,
        method: args.method,
        session: ses,
        useSessionCookies: true,
        redirect: 'manual',
      });
      let done = false;
      let hops = 0;
      let url = args.url;
      const cancel = () => finish(new Error('登录请求已取消'));
      const timeout = setTimeout(() => finish(new Error('站点响应超时')), 20000);
      function finish(value: Error | Reply) {
        if (done) return;
        done = true;
        clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
        if (value instanceof Error) {
          reject(value);
          req.abort();
        } else resolve(value);
      }
      signal.addEventListener('abort', cancel, { once: true });
      req.on('error', () => finish(new Error('无法连接站点，请检查网络')));
      req.on('redirect', (status, _method, address) => {
        if (args.redirect === 'manual') {
          finish({ status, url, headers: { location: address }, body: '' });
          req.abort();
        } else if (
          !allowed(address) ||
          ++hops > 12 ||
          new URL(address).origin !== new URL(url).origin
        ) {
          finish(new Error('请在登录窗口完成跨站跳转'));
        } else {
          url = address;
          req.followRedirect();
        }
      });
      req.on('response', (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 32 * 1024 * 1024) finish(new Error('站点响应过大'));
          else chunks.push(chunk);
        });
        const failed = () => finish(new Error('站点响应中断'));
        res.on('error', failed);
        res.on('aborted', failed);
        res.on('end', () => {
          const headers: Record<string, string> = {};
          for (const key of ['content-type', 'location', 'date', 'last-modified', 'etag']) {
            const value = res.headers[key];
            if (value) headers[key] = Array.isArray(value) ? value.join(', ') : value;
          }
          finish({
            status: res.statusCode,
            url,
            headers,
            body: Buffer.concat(chunks).toString(args.encoding),
          });
        });
      });
      try {
        for (const [name, value] of Object.entries(args.headers ?? {})) req.setHeader(name, value);
        req.end(args.body);
      } catch {
        finish(new Error('站点请求参数无效'));
      }
    });
  }
  return {
    get,
    check,
    async call(method: string, input: unknown) {
      requireGrant(app, 'browser.session');
      if (method === 'browser.clear') {
        // 旧请求可能在退出后才带回 Set-Cookie。注销整个内存分区，下一次访问使用全新的分区。
        lifetime.abort();
        lifetime = new AbortController();
        pending = undefined;
        removeCredential(credential);
        return;
      }
      const signal = AbortSignal.any([app.signal, lifetime.signal]);
      if (method === 'browser.request') {
        const args = query.parse(input);
        check(args.url);
        const ses = await get();
        signal.throwIfAborted();
        return request(ses, args);
      }
      if (method === 'browser.open') {
        const options = login.parse(input);
        for (const address of [options.url, ...(options.finish ?? [])]) check(address);
        const ses = await get();
        signal.throwIfAborted();
        return open(ses, options);
      }
      if (method === 'browser.hasCookies') {
        const url = httpsUrl.optional().parse(input);
        if (url) check(url);
        const cookies = await (await get()).cookies.get(url ? { url } : {});
        signal.throwIfAborted();
        return cookies.some(matches);
      }
      throw new Error('未知的浏览器操作');
    },
  };
}
