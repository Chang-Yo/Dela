import { EventEmitter } from 'node:events';
import { basename } from 'node:path';
import type { WebContents, WebPreferences } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  workspace: {},
  contents: new Map<number, WebContents>(),
  registerPreviewHost: vi.fn(),
  settings: new Map<string, string>(),
  pages: {
    on: vi.fn(),
    cookies: {
      get: vi.fn(),
      on: vi.fn(),
      flushStore: vi.fn(),
    },
    flushStorageData: vi.fn(),
    getUserAgent: vi.fn(() => 'Chromium'),
    setUserAgent: vi.fn(),
    setDownloadPath: vi.fn(),
    setProxy: vi.fn(),
    closeAllConnections: vi.fn(),
    clearCache: vi.fn(),
    clearData: vi.fn(),
    fetch: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
  },
  emit: vi.fn(),
  openExternal: vi.fn(),
  showItemInFolder: vi.fn(),
}));
vi.mock('electron', () => ({
  app: {
    getPreferredSystemLanguages: () => ['zh-CN', 'en-US'],
    getPath: () => 'downloads',
    isHardwareAccelerationEnabled: () => true,
  },
  shell: { openExternal: electron.openExternal, showItemInFolder: electron.showItemInFolder },
  session: { fromPartition: () => electron.pages },
  webContents: {
    fromId: (id: number) => electron.contents.get(id),
    getAllWebContents: () => [...electron.contents.values()],
  },
}));
vi.mock('../../../../core/ports', () => ({
  emit: electron.emit,
  hostPorts: () => ({ workspaceClient: () => electron.workspace }),
}));
vi.mock('../../../settings', () => ({
  getKeybindingOverrides: () => ({}),
  readSetting: (key: string) => electron.settings.get(key),
  writeSetting: (key: string, value: string) => electron.settings.set(key, value),
}));
vi.mock('../../../workspace', () => ({
  attachContextMenu: () => {},
  registerPreviewHost: electron.registerPreviewHost,
}));
import {
  attachBrowserPages,
  browserModule,
  configureBrowserSession,
  openWebLink,
  readBrowser,
} from '../../index';
import type { BrowserDownload } from '../../contract';
import { watchBrowserCookies } from '../site-data';

function attachPage() {
  const host = new EventEmitter();
  attachBrowserPages(host as WebContents);
  const page = Object.assign(new EventEmitter(), { id: 17, setWindowOpenHandler: vi.fn() });
  host.emit('did-attach-webview', {}, page);
  const open = page.setWindowOpenHandler.mock.calls[0]![0] as (details: { url: string }) => unknown;
  return { host, page, open };
}

beforeEach(() => {
  vi.useFakeTimers();
  electron.contents.clear();
  electron.emit.mockClear();
  electron.openExternal.mockClear();
  electron.settings.clear();
  electron.pages.cookies.get.mockResolvedValue([]);
  electron.pages.cookies.flushStore.mockClear();
  electron.pages.clearData.mockClear();
});
afterEach(() => vi.useRealTimers());

it('网页链接默认在内置标签打开，修改偏好立即生效，明确外开时始终走系统浏览器', async () => {
  const ipc = browserModule.ipc!;
  const url = 'http://localhost:3000/course?week=3#homework';
  expect(await ipc.call('preferences', undefined)).toMatchObject({ openLinksInBrowser: true });
  openWebLink(url);
  expect(electron.emit).toHaveBeenCalledExactlyOnceWith(ipc.contract, 'openPage', url);
  expect(electron.openExternal).not.toHaveBeenCalled();

  await ipc.call('openExternal', url);
  expect(electron.openExternal).toHaveBeenCalledExactlyOnceWith(url);
  await ipc.call('setOpenLinksInBrowser', false);
  expect(await ipc.call('preferences', undefined)).toMatchObject({ openLinksInBrowser: false });
  openWebLink(url);
  expect(electron.openExternal).toHaveBeenCalledTimes(2);
  expect(electron.emit).toHaveBeenCalledOnce();
});

it('应用链接和显式外开都只接受网页地址', () => {
  const url = 'file:///tmp/example.txt';
  openWebLink(url);
  expect(() => browserModule.ipc!.call('openExternal', url)).toThrow();
  expect(electron.emit).not.toHaveBeenCalled();
  expect(electron.openExternal).not.toHaveBeenCalled();
});

it('只列出工作台的内置网页，同网址也按标签读取，关闭后不能串到另一个页面', async () => {
  const first = '889012b3-fc20-43d5-8ea9-c738c0c3384e';
  const second = '3672c172-e451-41ce-9dca-b4638303518b';
  const add = (contentsId: number, tab: string, session = electron.pages) => {
    const page = {
      session,
      hostWebContents: electron.workspace,
      getType: () => 'webview',
      getURL: () => 'https://name:password@example.com/course?token=private#secret',
      getTitle: () => '课程',
      isLoadingMainFrame: () => false,
      isDestroyed: () => false,
      executeJavaScriptInIsolatedWorld: async () => ({ text: '页面' + contentsId, scrollY: 42 }),
    };
    electron.contents.set(contentsId, page as unknown as WebContents);
    browserModule.ipc!.call('syncTab', {
      contentsId,
      tab,
      state: contentsId === 2 ? 'visible' : 'hidden',
    });
  };
  add(1, first);
  add(2, second);
  add(3, '61271b9c-49eb-4f04-94d4-205a268c5847', { ...electron.pages });
  expect(await readBrowser({})).toMatchObject({
    tabs: [
      { tab: second, visible: true, url: 'https://example.com/course' },
      { tab: first, visible: false, url: 'https://example.com/course' },
    ],
  });
  expect(await readBrowser({ tab: first })).toMatchObject({ text: '页面1' });
  electron.contents.delete(1);
  await expect(readBrowser({ tab: first })).rejects.toThrow();
  expect(await readBrowser({ tab: second })).toMatchObject({ text: '页面2' });
});

it('内置网页使用实际 Chromium 版本，切换网页语言时保留平台和版本', async () => {
  const platform = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36';
  const agent = platform + ' Chrome/152.0.7977.169 Safari/537.36';
  const { getUserAgent, setUserAgent } = electron.pages;
  getUserAgent.mockReturnValueOnce(
    platform + ' dela/3.7.0 Chrome/152.0.7977.169 Electron/44.13.3 Safari/537.36',
  );
  await configureBrowserSession();
  expect(setUserAgent).toHaveBeenLastCalledWith(agent, 'zh-CN,en-US');

  getUserAgent.mockReturnValueOnce(agent);
  await browserModule.ipc!.call('setLanguage', 'fr-FR');
  expect(setUserAgent).toHaveBeenLastCalledWith(agent, 'fr-FR');
});

it('内置网页默认跟随系统，保存代理后切断旧连接并保留 Agent 的独立配置', async () => {
  const ipc = browserModule.ipc!;
  const agent = JSON.stringify({ mode: 'off', url: '' });
  electron.settings.set('agent-proxy', agent);
  const initial = ipc.call('proxy', undefined);
  expect(initial).toEqual({ mode: 'auto', url: '' });
  await ipc.call('setProxy', { mode: 'manual', url: '127.0.0.1:7890' });
  expect(electron.pages.setProxy).toHaveBeenLastCalledWith({
    mode: 'fixed_servers',
    proxyRules: 'http://127.0.0.1:7890',
  });
  expect(ipc.call('proxy', undefined)).toEqual({ mode: 'manual', url: 'http://127.0.0.1:7890' });
  expect(electron.pages.closeAllConnections).toHaveBeenCalledOnce();
  await ipc.call('setProxy', { mode: 'off', url: '' });
  expect(electron.pages.setProxy).toHaveBeenLastCalledWith({ mode: 'direct' });
  await ipc.call('setProxy', initial);
  expect(electron.pages.setProxy).toHaveBeenLastCalledWith({ mode: 'system' });
  expect(electron.settings.get('agent-proxy')).toBe(agent);
});

it('同名网页下载独立推进，只能按任务定位完成后实际保存的文件', async () => {
  await configureBrowserSession();
  const ipc = browserModule.ipc!;
  const [, start] = electron.pages.on.mock.calls.find(([name]) => name === 'will-download')!;
  const list = () => ipc.call('downloads', undefined) as BrowserDownload[];
  const begin = () => {
    const item = Object.assign(new EventEmitter(), {
      getFilename: () => 'notes.pdf',
      getSavePath: vi.fn(() => ''),
      getReceivedBytes: vi.fn(() => 0),
      getTotalBytes: () => 0,
      getState: () => 'progressing',
      isPaused: () => false,
      cancel: vi.fn(),
    });
    start({}, item);
    return item;
  };
  const first = begin();
  const second = begin();
  const [latest, previous] = list();
  expect(latest!.id).not.toBe(previous!.id);
  first.getReceivedBytes.mockReturnValue(42);
  first.emit('updated', {}, 'progressing');
  expect(electron.emit).toHaveBeenLastCalledWith(ipc.contract, 'downloads', [
    latest,
    { ...previous, received: 42 },
  ]);
  await ipc.call('downloadAction', { id: latest!.id, action: 'cancel' });
  expect(second.cancel).toHaveBeenCalledOnce();
  expect(first.cancel).not.toHaveBeenCalled();
  second.emit('done', {}, 'cancelled');
  await expect(ipc.call('downloadAction', { id: latest!.id, action: 'reveal' })).rejects.toThrow();
  first.getSavePath.mockReturnValue(import.meta.filename);
  first.emit('done', {}, 'completed');
  expect(list()).toEqual([
    { ...previous, received: 42, state: 'completed', name: basename(import.meta.filename) },
    { ...latest, state: 'cancelled' },
  ]);
  await ipc.call('downloadAction', { id: previous!.id, action: 'reveal', path: 'other.pdf' });
  expect(electron.showItemInFolder).toHaveBeenCalledExactlyOnceWith(import.meta.filename);
});

it('单独清除网页缓存保留浏览器登录数据', async () => {
  await browserModule.ipc!.call('clearCache', undefined);
  expect(electron.pages.clearCache).toHaveBeenCalledOnce();
  expect(electron.pages.clearData).not.toHaveBeenCalled();
});

it('持久 Cookie 的新增和退出登录都及时写入，不延长会话 Cookie', async () => {
  watchBrowserCookies();
  const { cookies } = electron.pages;
  const changed = cookies.on.mock.lastCall![1];
  changed({}, { session: true }, 'explicit', false);
  await vi.runOnlyPendingTimersAsync();
  expect(cookies.flushStore).not.toHaveBeenCalled();
  changed({}, { session: false }, 'explicit', false);
  changed({}, { session: false }, 'explicit', false);
  await vi.runOnlyPendingTimersAsync();
  expect(cookies.flushStore).toHaveBeenCalledOnce();
  changed({}, { session: false }, 'expired', true);
  await vi.runOnlyPendingTimersAsync();
  expect(cookies.flushStore).toHaveBeenCalledTimes(2);
});

it('按可注册域归组，只向设置返回网站与数量，清理不会越过独立站点', async () => {
  const ipc = browserModule.ipc!;
  electron.pages.cookies.get.mockResolvedValue([
    { domain: '.example.co.uk', name: 'sid', value: 'private', session: false },
    { domain: 'mail.example.co.uk', session: true },
    { domain: 'me.github.io', session: true },
    { domain: 'you.github.io', session: true },
  ]);
  const list = await ipc.call('sites', undefined);
  expect(list).toEqual([
    {
      domain: 'example.co.uk',
      hosts: ['example.co.uk', 'mail.example.co.uk'],
      persistentCookies: 1,
      sessionCookies: 1,
      hasStorage: false,
      openTabs: 0,
    },
    expect.objectContaining({ domain: 'me.github.io' }),
    expect.objectContaining({ domain: 'you.github.io' }),
  ]);
  await expect(ipc.call('clearSite', 'github.io')).rejects.toThrow();
  await expect(ipc.call('clearSite', 'missing.example')).rejects.toThrow();
  expect(electron.pages.clearData).not.toHaveBeenCalled();
  await ipc.call('clearSite', 'example.co.uk');
  const [filter] = electron.pages.clearData.mock.lastCall!;
  expect(new Set(filter.origins)).toEqual(
    new Set([
      'https://example.co.uk',
      'http://example.co.uk',
      'https://mail.example.co.uk',
      'http://mail.example.co.uk',
    ]),
  );
  expect(filter.dataTypes).toContain('cookies');
});

it('只有本地数据的网站在关标签后仍可清理，记录仅保留来源且不混入校园分区', async () => {
  const ipc = browserModule.ipc!;
  const page = {
    session: electron.pages,
    hostWebContents: electron.workspace,
    getType: () => 'webview',
    getURL: () => 'http://account.example.test:8080/document?code=private#section',
    isLoadingMainFrame: () => false,
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: vi.fn(async () => true).mockResolvedValueOnce(false),
  };
  const campus = { ...page, session: {}, executeJavaScriptInIsolatedWorld: vi.fn() };
  electron.contents.set(1, page as unknown as WebContents);
  electron.contents.set(2, campus as unknown as WebContents);
  expect(await ipc.call('sites', undefined)).toEqual([]);
  await ipc.call('syncTab', {
    contentsId: 1,
    tab: '889012b3-fc20-43d5-8ea9-c738c0c3384e',
    state: 'closed',
  });
  expect(campus.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
  expect([...electron.settings.values()]).toEqual(['http://account.example.test:8080']);
  electron.contents.clear();
  expect(await ipc.call('sites', undefined)).toMatchObject([
    { domain: 'example.test', openTabs: 0, hasStorage: true, persistentCookies: 0 },
  ]);
  await ipc.call('clearSite', 'example.test');
  expect(electron.pages.clearData).toHaveBeenCalledWith(
    expect.objectContaining({
      origins: ['http://account.example.test:8080'],
      dataTypes: expect.arrayContaining(['localStorage', 'indexedDB']),
    }),
  );
  expect(await ipc.call('sites', undefined)).toEqual([]);
});

it('webview 上的属性不能放宽网页的隔离', () => {
  const { host } = attachPage();
  const preferences: WebPreferences = {
    preload: 'C:/evil.js',
    partition: 'persist:dela-campus',
    nodeIntegration: true,
    contextIsolation: false,
    sandbox: false,
    webSecurity: false,
  };
  host.emit('will-attach-webview', {}, preferences, {});
  expect(preferences).toMatchObject({
    partition: 'persist:dela-browser',
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
  });
  expect(preferences).not.toHaveProperty('preload');
});

it('只通过网页会话加载当前标签声明的图标，切走页面或关闭标签即失效', async () => {
  const { page } = attachPage();
  const [host, handler] = electron.registerPreviewHost.mock.lastCall!;
  expect(host).toBe('browser-icon');
  const icon = 'https://example.org/icon.png';
  const file = 'file:///private.png';
  const getIcon = (src: string, id = page.id) => {
    const url = new URL('dela-resource://browser-icon/' + id);
    url.searchParams.set('src', src);
    return handler(new Request(url), url) as Promise<Response>;
  };
  expect((await getIcon(icon)).status).toBe(404);
  page.emit('page-favicon-updated', {}, [icon, file]);
  expect((await getIcon(file)).status).toBe(404);
  expect((await getIcon(icon, 18)).status).toBe(404);
  expect((await getIcon('https://example.org/other.png')).status).toBe(404);
  electron.pages.fetch.mockResolvedValueOnce(
    new Response('image', { headers: { 'Content-Type': 'image/png' } }),
  );
  const response = await getIcon(icon);
  expect(response.headers.get('Content-Type')).toBe('image/png');
  expect(await response.text()).toBe('image');
  page.emit('did-navigate');
  expect((await getIcon(icon)).status).toBe(404);
  page.emit('page-favicon-updated', {}, [icon]);
  page.emit('destroyed');
  expect((await getIcon(icon)).status).toBe(404);
  expect(electron.pages.fetch).toHaveBeenCalledExactlyOnceWith(
    icon,
    expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
  );
});

it('网页拿不到摄像头、定位等系统权限', () => {
  attachPage();
  const request = electron.pages.setPermissionRequestHandler.mock.lastCall![0];
  const granted = (permission: string) => {
    const callback = vi.fn();
    request({}, permission, callback);
    return callback.mock.lastCall![0];
  };
  expect(['media', 'geolocation', 'notifications', 'openExternal'].map(granted)).toEqual([
    false,
    false,
    false,
    false,
  ]);
});

it('转发网页快捷键时保留来源页面，普通输入和输入法组合键仍交给网页', () => {
  const { page } = attachPage();
  const event = { preventDefault: vi.fn() };
  const mod = process.platform === 'darwin' ? { meta: true } : { control: true };
  for (const key of ['l', 'f', '=', '-', '0']) {
    page.emit('before-input-event', event, { type: 'keyDown', key, ...mod });
    expect(electron.emit).toHaveBeenLastCalledWith(expect.anything(), 'shortcut', {
      contentsId: page.id,
      key: expect.objectContaining({ key }),
    });
  }
  page.emit('before-input-event', event, { type: 'keyDown', key: 'l' });
  page.emit('before-input-event', event, { type: 'keyDown', key: 'f', ...mod, isComposing: true });
  expect(event.preventDefault).toHaveBeenCalledTimes(5);
  expect(electron.emit).toHaveBeenCalledTimes(5);
});

it('新窗口只在用户刚操作过网页时转为新标签，且只接受网页地址', () => {
  const { page, open } = attachPage();
  expect(open({ url: 'https://ad.example/' })).toEqual({ action: 'deny' });
  expect(electron.emit).not.toHaveBeenCalled();

  page.emit('input-event', {}, { type: 'mouseDown' });
  expect(open({ url: 'https://sjtu.edu.cn/' })).toEqual({ action: 'deny' });
  open({ url: 'file:///C:/secret' });
  expect(electron.emit).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    'openPage',
    'https://sjtu.edu.cn/',
  );

  vi.advanceTimersByTime(5000);
  open({ url: 'https://ad.example/' });
  expect(electron.emit).toHaveBeenCalledOnce();
});
