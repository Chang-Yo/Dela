import { randomUUID } from 'node:crypto';
import { app, BrowserWindow } from 'electron';
import { z } from 'zod';
import { hostPorts } from '../../../core/ports';
import { hasConsented, usageStatisticsDisclosed } from './consent';
import { readSetting, writeSetting } from './prefs';

const dayMs = 24 * 60 * 60 * 1000;
const shanghaiOffsetMs = 8 * 60 * 60 * 1000;
const captureResponse = z.object({
  results: z.record(z.string(), z.object({ result: z.string() })),
});

export function usageStatistics() {
  const preference = readSetting('usage-statistics');
  return {
    enabled: preference === undefined || preference === '1',
    available:
      app.isPackaged && Boolean(process.env.POSTHOG_PROJECT_TOKEN) && usageStatisticsDisclosed,
  };
}

export function setUsageStatistics(enabled: boolean) {
  writeSetting('usage-statistics', enabled ? '1' : '0');
  if (enabled) void reportDailyOpen();
  return usageStatistics();
}

export async function reportDailyOpen(): Promise<void> {
  try {
    const { enabled, available } = usageStatistics();
    if (!available || !enabled) return;
    const window = BrowserWindow.getFocusedWindow();
    if (!window?.isVisible() || window.webContents !== hostPorts().workspaceClient()) return;

    const now = Date.now();
    if (now < Number(readSetting('usage-next-at') ?? 0) || !hasConsented()) return;
    const saved = z.uuidv4().safeParse(readSetting('usage-installation-id'));
    const installationId = saved.success ? saved.data : randomUUID();
    if (!saved.success) writeSetting('usage-installation-id', installationId);

    // 请求发出前先挡住重复聚焦。失败后只在下一次回到前台时重试，成功后等到北京时间次日。
    const nextMidnight =
      (Math.floor((now + shanghaiOffsetMs) / dayMs) + 1) * dayMs - shanghaiOffsetMs;
    writeSetting('usage-next-at', String(Math.min(now + 60_000, nextMidnight)));
    const accepted = await sendOpenEvent(installationId, new Date(now).toISOString());
    if (accepted && Date.now() < nextMidnight) writeSetting('usage-next-at', String(nextMidnight));
  } catch {
    // 统计不可用时不影响打开窗口或确认条款。
  }
}

async function sendOpenEvent(installationId: string, timestamp: string): Promise<boolean> {
  const uuid = randomUUID();
  const response = await fetch('https://eu.i.posthog.com/i/v1/analytics/events', {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: {
      Authorization: 'Bearer ' + process.env.POSTHOG_PROJECT_TOKEN,
      'Content-Type': 'application/json',
      'User-Agent': 'Dela',
      'PostHog-Sdk-Info': 'dela/1.0.0',
      'PostHog-Request-Id': randomUUID(),
      'PostHog-Attempt': '1',
      'PostHog-Request-Timestamp': timestamp,
    },
    body: JSON.stringify({
      created_at: timestamp,
      batch: [
        {
          event: 'app_opened',
          uuid,
          timestamp,
          distinct_id: installationId,
          properties: { $geoip_disable: true },
          options: { process_person_profile: false },
        },
      ],
    }),
  });
  if (!response.ok) return false;
  const { results } = captureResponse.parse(await response.json());
  const result = results[uuid]?.result;
  return result === 'ok' || result === 'warning';
}
