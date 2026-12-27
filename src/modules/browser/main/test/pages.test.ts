import { EventEmitter } from 'node:events';
import type { WebContents, WebPreferences } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  registerPreviewHost: vi.fn(),
  settings: new Map<string, string>(),
  pages: {
    setProxy: vi.fn(),
    closeAllConnections: vi.fn(),
    clearCache: vi.fn(),
    clearData: vi.fn(),
    fetch: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
  },
  emit: vi.fn(),
}));
vi.mock('electron', () => ({
  session: { fromPartition: () => electron.pages },
}));
vi.mock('../../../../core/ports', () => ({
  emit: electron.emit,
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
import { attachBrowserPages, browserModule } from '../../index';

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
  electron.emit.mockClear();
  electron.settings.clear();
  electron.pages.clearData.mockClear();
});
afterEach(() => vi.useRealTimers());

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

it('单独清除网页缓存保留浏览器登录数据', async () => {
  await browserModule.ipc!.call('clearCache', undefined);
  expect(electron.pages.clearCache).toHaveBeenCalledOnce();
  expect(electron.pages.clearData).not.toHaveBeenCalled();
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
