import { EventEmitter } from 'node:events';
import type { WebContents, WebPreferences } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  pages: { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() },
  emit: vi.fn(),
}));
vi.mock('electron', () => ({ session: { fromPartition: () => electron.pages } }));
vi.mock('../../../../core/ports', () => ({ emit: electron.emit }));
vi.mock('../../../settings', () => ({ getKeybindingOverrides: () => ({}) }));
vi.mock('../../../workspace', () => ({ attachContextMenu: () => {} }));
import { attachBrowserPages } from '../pages';

function attachPage() {
  const host = new EventEmitter();
  attachBrowserPages(host as WebContents);
  const page = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() });
  host.emit('did-attach-webview', {}, page);
  const open = page.setWindowOpenHandler.mock.calls[0]![0] as (details: { url: string }) => unknown;
  return { host, page, open };
}

beforeEach(() => {
  vi.useFakeTimers();
  electron.emit.mockClear();
});
afterEach(() => vi.useRealTimers());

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
