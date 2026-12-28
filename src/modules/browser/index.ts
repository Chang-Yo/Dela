// 浏览器：工作台里的网页标签。网页用独立分区与沙箱，不接触应用的会话、校园登录与 preload。
import { app, dialog, shell } from 'electron';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineModule } from '../../app/module';
import { emit } from '../../core/ports';
import { implement } from '../../core/protocol/contract';
import { readSetting, writeSetting } from '../settings';
import { proxySchema, type ProxySettings } from '../settings/contract';
import {
  browserContract,
  browserLanguageSchema,
  type BrowserLanguage,
  searchEngineDefault,
  searchEngineSchema,
  webUrlSchema,
} from './contract';
import { downloadAction, listDownloads, watchBrowserDownloads } from './main/downloads';
import { inspectElement, syncTab } from './main/pages';
import {
  browserSession,
  clearBrowserData,
  clearSite,
  listSites,
  watchBrowserCookies,
} from './main/site-data';

export { attachBrowserPages, readBrowser } from './main/pages';
export { flushBrowserSession } from './main/site-data';

const searchEngineKey = 'browser-search-engine';
const openLinksKey = 'browser-open-links';
const openLinksInBrowser = () => readSetting(openLinksKey) !== '0';

export function openWebLink(url: string): void {
  const page = webUrlSchema.safeParse(url);
  if (!page.success) return;
  if (openLinksInBrowser()) emit(browserContract, 'openPage', page.data);
  else void shell.openExternal(page.data);
}

const savedLanguage = () =>
  browserLanguageSchema.catch('system').parse(readSetting('browser-language'));
const downloads = () => readSetting('browser-download-folder') || app.getPath('downloads');

// Electron 要在 app.ready 前决定是否使用 GPU，此时数据库尚未打开。
const disabledFlag = () => join(app.getPath('userData'), 'disable-hardware-acceleration');
export const hardwareAccelerationEnabled = () => !existsSync(disabledFlag());

function savedProxy(): ProxySettings {
  const value = readSetting('browser-proxy');
  if (value) {
    try {
      return proxySchema.parse(JSON.parse(value));
    } catch {
      // 不把损坏的地址交给 Chromium。
    }
  }
  return { mode: 'auto', url: '' };
}

function applyProxy({ mode, url }: ProxySettings) {
  return browserSession().setProxy(
    mode === 'manual'
      ? { mode: 'fixed_servers', proxyRules: url }
      : { mode: mode === 'auto' ? 'system' : 'direct' },
  );
}

function applyUserAgent(language: BrowserLanguage) {
  const pages = browserSession();
  const languages =
    language === 'system'
      ? app.getPreferredSystemLanguages().join(',') || app.getLocale()
      : language;
  // 网站可能把应用版本当作浏览器版本。网页分区沿用当前 Chromium 的平台和版本。
  const userAgent = pages.getUserAgent().replace(/ (?:Dela|Electron)\/\S+/gi, '');
  pages.setUserAgent(userAgent, languages);
}

export async function configureBrowserSession() {
  watchBrowserCookies();
  watchBrowserDownloads();
  applyUserAgent(savedLanguage());
  browserSession().setDownloadPath(downloads());
  await applyProxy(savedProxy());
}

export const browserModule = defineModule({
  id: 'browser',
  ipc: implement(browserContract, {
    syncTab,
    inspectElement,
    searchEngine: () =>
      searchEngineSchema.catch(searchEngineDefault).parse(readSetting(searchEngineKey)),
    setSearchEngine: (engine) => {
      writeSetting(searchEngineKey, engine);
      return engine;
    },
    preferences: () => ({
      openLinksInBrowser: openLinksInBrowser(),
      language: savedLanguage(),
      downloadFolder: downloads(),
      defaultFolder: downloads() === app.getPath('downloads'),
      acceleration: hardwareAccelerationEnabled(),
      activeAcceleration: app.isHardwareAccelerationEnabled(),
    }),
    setOpenLinksInBrowser: (enabled) => writeSetting(openLinksKey, enabled ? '1' : '0'),
    openExternal: (url) => shell.openExternal(url),
    downloads: listDownloads,
    downloadAction,
    setLanguage: (language) => {
      writeSetting('browser-language', language);
      applyUserAgent(language);
    },
    changeDownloadFolder: async (action) => {
      let folder = '';
      if (action === 'choose') {
        const { canceled, filePaths } = await dialog.showOpenDialog({
          title: '选择浏览器下载文件夹',
          defaultPath: downloads(),
          properties: ['openDirectory', 'createDirectory'],
        });
        if (canceled || !filePaths[0]) return;
        folder = filePaths[0];
      }
      writeSetting('browser-download-folder', folder);
      browserSession().setDownloadPath(folder || app.getPath('downloads'));
    },
    setAcceleration: async (enabled) => {
      if (enabled) await rm(disabledFlag(), { force: true });
      else await writeFile(disabledFlag(), '');
    },
    proxy: savedProxy,
    setProxy: async (next) => {
      await applyProxy(next);
      writeSetting('browser-proxy', JSON.stringify(next));
      // 切换后不能复用原出口的连接。
      await browserSession().closeAllConnections();
      return next;
    },
    cacheSize: () => browserSession().getCacheSize(),
    clearCache: () => browserSession().clearCache(),
    sites: listSites,
    clearSite,
    clearData: clearBrowserData,
  }),
});
