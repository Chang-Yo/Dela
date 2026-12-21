import { CookieJar } from 'tough-cookie';
import type { Cookie } from 'electron';
import { readCredential, writeCredential } from '@dela/platform/data/credentials';

export function readCampusCookies(): CookieJar {
  const saved = readCredential('campus-cookies');
  return saved ? CookieJar.deserializeSync(saved) : new CookieJar();
}

export function writeCampusCookies(jar: CookieJar): void {
  writeCredential('campus-cookies', JSON.stringify(jar.serializeSync()));
}

export class CampusAuthError extends Error {}

export async function fetchCampusScript(url: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  headers.set('Cookie', readCampusCookies().getCookieStringSync(url));
  const response = await fetch(url, {
    ...options,
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) {
    const latest = readCampusCookies();
    for (const cookie of cookies) latest.setCookieSync(cookie, url);
    writeCampusCookies(latest);
  }
  return response;
}

export function updateCampusCookie(jar: CookieJar, cookie: Cookie, removed = false): void {
  const domain = cookie.domain?.replace(/^\./, '') ?? '';
  if (domain !== 'sjtu.edu.cn' && !domain.endsWith('.sjtu.edu.cn')) return;
  const url = `http${cookie.secure ? 's' : ''}://${domain}${cookie.path || '/'}`;
  const parts = [`${cookie.name}=${cookie.value}`, `Path=${cookie.path || '/'}`];
  if (!cookie.hostOnly) parts.push(`Domain=${domain}`);
  if (cookie.secure) parts.push('Secure');
  if (cookie.httpOnly) parts.push('HttpOnly');
  if (removed) parts.push('Max-Age=0');
  else if (cookie.expirationDate)
    parts.push(`Expires=${new Date(cookie.expirationDate * 1000).toUTCString()}`);
  if (cookie.sameSite === 'lax' || cookie.sameSite === 'strict')
    parts.push(`SameSite=${cookie.sameSite}`);
  else if (cookie.sameSite === 'no_restriction') parts.push('SameSite=None');
  jar.setCookieSync(parts.join('; '), url);
}

export async function requestCampusScript(
  url: string,
  options: {
    service: string;
    loginError: string;
    loginStatus?: number;
    method?: 'GET' | 'POST';
    body?: string;
    headers?: Record<string, string>;
  },
): Promise<string> {
  let response: Response;
  try {
    response = await fetchCampusScript(url, {
      headers: options.headers,
      method: options.method,
      body: options.body,
    });
  } catch {
    throw new Error(`无法连接${options.service}，请检查网络后重试`, { cause: 'transient' });
  }
  const status = response.status;
  if ([401, 403, options.loginStatus].includes(status) || (status >= 300 && status < 400)) {
    await response.body?.cancel();
    throw new CampusAuthError(options.loginError);
  }
  if (status !== 200) {
    await response.body?.cancel();
    throw new Error(`${options.service}接口返回 ${status}`, {
      cause: [408, 500, 502, 503, 504].includes(status) ? 'transient' : undefined,
    });
  }
  return response.text();
}
