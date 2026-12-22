import { randomUUID } from 'node:crypto';
import { app, BrowserWindow } from 'electron';
import { z } from 'zod';
import { hostPorts } from '@dela-agent/platform/ports';
import { hasConsented, usageStatisticsDisclosed } from './consent';
import { readSetting, writeSetting } from './prefs';

const dailyOpen = z.object({ day: z.iso.date(), id: z.uuidv4(), nextAt: z.number() });

function todaysOpen(day: string) {
  const raw = readSetting('usage-daily-open');
  if (!raw) return;
  try {
    const saved = dailyOpen.safeParse(JSON.parse(raw)).data;
    if (saved?.day === day) return saved;
  } catch {
    return;
  }
}

export function usageStatistics() {
  const preference = readSetting('usage-statistics');
  return {
    enabled: preference === undefined || preference === '1',
    available: app.isPackaged && usageStatisticsDisclosed,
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
    const day = new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const saved = todaysOpen(day);
    if ((saved && now < saved.nextAt) || !hasConsented()) return;
    const id = saved?.id ?? randomUUID();
    const schedule = (nextAt: number) =>
      writeSetting('usage-daily-open', JSON.stringify({ day, id, nextAt }));

    // 先写入重试时间，避免窗口反复聚焦时并发上报。
    schedule(now + 60_000);
    const response = await fetch('https://dela.changyo.me/api/activity', {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Dela' },
      body: JSON.stringify({ day, id }),
    });
    const midnight = Date.parse(day + 'T00:00:00+08:00') + 86_400_000;
    if (response.status === 204 && Date.now() < midnight) schedule(midnight);
  } catch {
    // 统计不可用时不影响打开窗口或确认条款。
  }
}
