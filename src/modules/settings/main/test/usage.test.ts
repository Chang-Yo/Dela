import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import { settingsSchema } from '../../data/schema';
import { recordConsent } from '../consent';
import { readSetting } from '../prefs';
import { reportDailyOpen, setUsageStatistics, usageStatistics } from '../usage';

const { app, window } = vi.hoisted(() => ({
  app: { isPackaged: true, getVersion: () => '1.0.0' },
  window: { isVisible: vi.fn(() => true), webContents: {} },
}));
vi.mock('electron', () => ({ app, BrowserWindow: { getFocusedWindow: () => window } }));

let database: Database.Database;
const capture = vi.fn(async (_url: string, init: RequestInit) => {
  const { batch } = JSON.parse(String(init.body));
  return Response.json({ results: { [batch[0].uuid]: { result: 'ok' } } });
});

beforeEach(() => {
  database = new Database(':memory:');
  database.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  for (const table of settingsSchema.tables) database.exec(table);
  provideTestHostPorts({ database: () => database, workspaceClient: () => window.webContents });
  vi.stubEnv('POSTHOG_PROJECT_TOKEN', 'phc_test');
  vi.stubGlobal('fetch', capture.mockClear());
  vi.setSystemTime(new Date('2026-12-13T15:59:30Z'));
});

afterEach(() => {
  database.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('未同意新版条款、后台启动、开发版、缺少项目令牌时均不生成编号或发送数据', async () => {
  recordConsent();
  database.exec("UPDATE consent_records SET revision='2026-12-07' WHERE document='privacy'");
  await reportDailyOpen();
  recordConsent();
  window.isVisible.mockReturnValueOnce(false);
  await reportDailyOpen();
  app.isPackaged = false;
  await reportDailyOpen();
  app.isPackaged = true;
  vi.stubEnv('POSTHOG_PROJECT_TOKEN', '');
  await reportDailyOpen();
  expect(capture).not.toHaveBeenCalled();
  expect(readSetting('usage-installation-id')).toBeUndefined();
});

it('北京时间每天仅记录一次前台打开，跨日保留随机编号，关闭后再次同意也不恢复', async () => {
  recordConsent();
  expect(usageStatistics()).toEqual({ enabled: true, available: true });
  await Promise.all([reportDailyOpen(), reportDailyOpen()]);
  await reportDailyOpen();
  expect(capture).toHaveBeenCalledTimes(1);
  const id = readSetting('usage-installation-id');
  expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  vi.setSystemTime(new Date('2026-12-13T16:00:00Z'));
  await reportDailyOpen();
  vi.setSystemTime(new Date('2026-12-14T15:59:59Z'));
  await reportDailyOpen();
  expect(capture).toHaveBeenCalledTimes(2);
  for (const [url, init] of capture.mock.calls) {
    expect(url).toBe('https://eu.i.posthog.com/i/v1/analytics/events');
    expect(JSON.parse(String(init.body))).toEqual({
      created_at: expect.any(String),
      batch: [
        {
          event: 'app_opened',
          distinct_id: id,
          uuid: expect.any(String),
          timestamp: expect.any(String),
          properties: { $geoip_disable: true },
          options: { process_person_profile: false },
        },
      ],
    });
  }
  setUsageStatistics(false);
  vi.setSystemTime(new Date('2026-12-14T16:00:00Z'));
  recordConsent();
  await reportDailyOpen();
  expect(usageStatistics().enabled).toBe(false);
  expect(capture).toHaveBeenCalledTimes(2);
});

it('断网或服务端未接收时不会记作成功，稍后回到前台可以重试', async () => {
  recordConsent();
  capture
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ results: {} }));
  vi.setSystemTime(new Date('2026-12-13T01:00:00Z'));
  await reportDailyOpen();
  await reportDailyOpen();
  expect(capture).toHaveBeenCalledTimes(1);
  vi.setSystemTime(new Date('2026-12-13T01:01:00Z'));
  await reportDailyOpen();
  vi.setSystemTime(new Date('2026-12-13T01:02:00Z'));
  await reportDailyOpen();
  vi.setSystemTime(new Date('2026-12-13T01:03:00Z'));
  await reportDailyOpen();
  expect(capture).toHaveBeenCalledTimes(3);
});
