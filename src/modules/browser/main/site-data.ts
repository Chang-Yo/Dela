import { setTimeout as delay } from 'node:timers/promises';
import { session, webContents, type WebContents } from 'electron';
import { getPublicSuffix } from 'tough-cookie';
import { readSetting, writeSetting } from '../../settings';
import type { BrowserSite } from '../contract';

export const BROWSER_PARTITION = 'persist:dela-browser';
const storageKey = 'browser-storage-origins';

export const browserSession = () => session.fromPartition(BROWSER_PARTITION);

function openPages() {
  const pages = browserSession();
  return webContents
    .getAllWebContents()
    .filter(
      (page) =>
        page.getType() === 'webview' &&
        page.session === pages &&
        /^https?:\/\//.test(page.getURL()),
    );
}

// Electron 可列出 Cookie，但没有枚举本地存储来源的接口。只记录检测到数据的源，不保留路径或内容。
function storageOrigins() {
  const lines = readSetting(storageKey)?.split('\n') ?? [];
  return new Set(
    lines.filter((line) => /^https?:\/\//.test(line) && URL.parse(line)?.origin === line),
  );
}

const storageCheck = `(async () => {
  if (localStorage.length) return true;
  if (navigator.storage) return (await navigator.storage.estimate()).usage > 0;
  return (await indexedDB.databases()).length > 0;
})()`;

export async function observeSiteStorage(page: WebContents) {
  const url = URL.parse(page.getURL());
  if (!url || !/^https?:$/.test(url.protocol) || page.isLoadingMainFrame()) return;
  // 无响应的标签不能一直挡住关页和其他站点的清理。
  const stored: unknown = await Promise.race([
    page.executeJavaScriptInIsolatedWorld(1002, [{ code: storageCheck }]),
    delay(1000, undefined, { ref: false }),
  ]).catch(() => undefined);
  if (
    typeof stored !== 'boolean' ||
    page.isDestroyed() ||
    URL.parse(page.getURL())?.origin !== url.origin
  )
    return;
  const origins = storageOrigins();
  if (origins.has(url.origin) === stored) return;
  if (stored) {
    origins.add(url.origin);
    page.session.flushStorageData();
  } else origins.delete(url.origin);
  writeSetting(storageKey, [...origins].join('\n'));
}

async function flushData() {
  const pages = browserSession();
  pages.flushStorageData();
  await pages.cookies.flushStore();
}

// 强制重启不会走退出流程。合并同一次登录的多条变更，保留网站原定的过期和会话策略。
export function watchBrowserCookies() {
  let pending = false;
  browserSession().cookies.on('changed', (_event, cookie) => {
    if (cookie.session || pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      void flushData().catch(() => console.warn('内置浏览器暂时无法写入网站数据'));
    }, 500).unref();
  });
}

export async function flushBrowserSession() {
  await Promise.all([flushData(), ...openPages().map(observeSiteStorage)]);
}

// Chromium 按可注册域清 Cookie，按完整来源（包括端口）清本地数据。两者要在确认前归到同一组。
function siteDomain(host: string) {
  return getPublicSuffix(host, { allowSpecialUseDomain: true, ignoreError: true }) ?? host;
}

async function siteGroups() {
  const pages = openPages();
  await Promise.all(pages.map(observeSiteStorage));
  const groups = new Map<string, Omit<BrowserSite, 'hosts'> & { origins: Set<string> }>();
  function group(host: string) {
    const domain = siteDomain(host);
    let item = groups.get(domain);
    if (!item) {
      item = {
        domain,
        origins: new Set(),
        persistentCookies: 0,
        sessionCookies: 0,
        hasStorage: false,
        openTabs: 0,
      };
      groups.set(domain, item);
    }
    return item;
  }
  for (const origin of storageOrigins()) {
    const item = group(new URL(origin).hostname);
    item.origins.add(origin);
    item.hasStorage = true;
  }
  for (const cookie of await browserSession().cookies.get({})) {
    const host = cookie.domain?.replace(/^\./, '');
    if (!host) continue;
    const item = group(host);
    item.origins.add('https://' + host);
    item.origins.add('http://' + host);
    if (cookie.session) item.sessionCookies++;
    else item.persistentCookies++;
  }
  for (const page of pages) {
    if (page.isDestroyed()) continue;
    const url = URL.parse(page.getURL());
    if (!url || !/^https?:$/.test(url.protocol)) continue;
    const item = groups.get(siteDomain(url.hostname));
    if (item) {
      item.origins.add(url.origin);
      item.openTabs++;
    }
  }
  return groups;
}

export async function listSites(): Promise<BrowserSite[]> {
  const groups = await siteGroups();
  return Array.from(groups.values(), ({ origins, ...item }) => ({
    ...item,
    hosts: [...new Set(Array.from(origins, (origin) => new URL(origin).hostname))].sort(),
  })).sort((a, b) => a.domain.localeCompare(b.domain));
}

export async function clearSite(domain: string) {
  const site = (await siteGroups()).get(domain);
  // 只用主进程重新核实的来源。空 origins 在 Electron 中可能清掉整个分区。
  if (!site?.origins.size) throw new Error('该网站的数据已变化，请刷新列表。');
  await browserSession().clearData({
    origins: [...site.origins],
    originMatchingMode: 'origin-in-all-contexts',
    dataTypes: [
      'cookies',
      'cache',
      'localStorage',
      'indexedDB',
      'fileSystems',
      'serviceWorkers',
      'backgroundFetch',
      'webSQL',
    ],
  });
  const origins = storageOrigins();
  for (const origin of site.origins) origins.delete(origin);
  writeSetting(storageKey, [...origins].join('\n'));
  await flushData();
}

export async function clearBrowserData() {
  await browserSession().clearData();
  writeSetting(storageKey, '');
  await flushData();
}
