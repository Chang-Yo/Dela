import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import { settingsSchema } from '../../data/schema';
import { recordConsent } from '../consent';
import { writeSetting } from '../prefs';
import { reportDailyOpen, setUsageStatistics, usageStatistics } from '../usage';

const { app, window } = vi.hoisted(() => ({
  app: { isPackaged: true, getVersion: () => '1.0.0' },
  window: { isVisible: vi.fn(() => true), webContents: {} },
}));
vi.mock('electron', () => ({ app, BrowserWindow: { getFocusedWindow: () => window } }));

let database: Database.Database;
const capture = vi.fn<typeof fetch>();

beforeEach(() => {
  database = new Database(':memory:');
  database.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  for (const table of settingsSchema.tables) database.exec(table);
  provideTestHostPorts({ database: () => database, workspaceClient: () => window.webContents });
  vi.stubGlobal(
    'fetch',
    capture.mockReset().mockResolvedValue(new Response(null, { status: 204 })),
  );
  vi.setSystemTime(new Date('2026-12-15T15:59:30Z'));
});

afterEach(() => {
  database.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('未同意新版条款、后台启动、开发版均不生成编号或发送数据', async () => {
  recordConsent();
  database.exec("UPDATE consent_records SET revision='2026-12-13' WHERE document='privacy'");
  await reportDailyOpen();
  recordConsent();
  window.isVisible.mockReturnValueOnce(false);
  await reportDailyOpen();
  app.isPackaged = false;
  await reportDailyOpen();
  app.isPackaged = true;
  expect(capture).not.toHaveBeenCalled();
  expect(database.prepare('SELECT key FROM workspace_settings').all()).toEqual([]);
});

it('升级后不发送旧编号，同日去重，北京时间零点换号', async () => {
  recordConsent();
  const oldId = crypto.randomUUID();
  writeSetting('usage-installation-id', oldId);
  writeSetting('usage-next-at', String(Date.now() + 30_000));
  expect(usageStatistics()).toEqual({ enabled: true, available: true });
  await Promise.all([reportDailyOpen(), reportDailyOpen()]);
  await reportDailyOpen();
  expect(capture).toHaveBeenCalledTimes(1);
  vi.setSystemTime(new Date('2026-12-15T16:00:00Z'));
  await reportDailyOpen();
  vi.setSystemTime(new Date('2026-12-16T15:59:59Z'));
  await reportDailyOpen();
  expect(capture).toHaveBeenCalledTimes(2);
  const ids = capture.mock.calls.map(([url, init], index) => {
    expect(url).toBe('https://dela.changyo.me/api/activity');
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error' });
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({
      day: ['2026-12-15', '2026-12-16'][index],
      id: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      ),
    });
    return body.id;
  });
  expect(new Set([oldId, ...ids]).size).toBe(3);
});

it('关闭后再次同意条款也不恢复，手动开启后才上报', async () => {
  setUsageStatistics(false);
  recordConsent();
  await reportDailyOpen();
  expect(usageStatistics().enabled).toBe(false);
  expect(capture).not.toHaveBeenCalled();
  setUsageStatistics(true);
  await reportDailyOpen();
  expect(capture).toHaveBeenCalledTimes(1);
});

it('断网或服务端未接收时不会记作成功，稍后回到前台可以重试', async () => {
  recordConsent();
  capture
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  for (const minute of [0, 0, 1, 2, 3]) {
    vi.setSystemTime(Date.UTC(2026, 11, 15, 1, minute));
    await reportDailyOpen();
  }
  expect(capture).toHaveBeenCalledTimes(3);
  expect(new Set(capture.mock.calls.map(([, init]) => init?.body)).size).toBe(1);
});
