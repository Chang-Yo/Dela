import { execFile } from 'node:child_process';
import { app } from 'electron';
import { readSetting, writeSetting } from './prefs';

export const shellMenuKeys = [
  'HKCU\\Software\\Classes\\Directory\\shell\\Dela',
  'HKCU\\Software\\Classes\\*\\shell\\Dela',
] as const;

export const shellMenuTitle = '在 Dela 中打开';

export function shellMenuInstallCommands(exePath: string): string[][] {
  return shellMenuKeys.flatMap((key) => [
    ['add', key, '/ve', '/d', shellMenuTitle, '/f'],
    ['add', key, '/v', 'Icon', '/d', exePath, '/f'],
    ['add', `${key}\\command`, '/ve', '/d', `"${exePath}" "%1"`, '/f'],
  ]);
}

export function shellMenuDeleteCommands(): string[][] {
  return shellMenuKeys.map((key) => ['delete', key, '/f']);
}

export function shellMenuQueryCommands(): string[][] {
  return shellMenuKeys.map((key) => ['query', key, '/ve']);
}

function runReg(args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('reg.exe', args, { windowsHide: true }, (error) => resolve(!error));
  });
}

async function shellMenuRegistered(): Promise<boolean> {
  const results = await Promise.all(shellMenuQueryCommands().map(runReg));
  return results.every(Boolean);
}

async function applyShellMenu(exePath: string, enabled: boolean): Promise<void> {
  for (const command of enabled ? shellMenuInstallCommands(exePath) : shellMenuDeleteCommands())
    await runReg(command);
  if ((await shellMenuRegistered()) === enabled) return;
  throw new Error(enabled ? '写入右键菜单失败，请重试。' : '移除右键菜单失败，请重试。');
}

export const shellMenuAvailable = (): boolean => process.platform === 'win32' && app.isPackaged;

export async function openWithMenu() {
  const available = shellMenuAvailable();
  return {
    enabled: available ? await shellMenuRegistered() : readSetting('open-with-menu') === '1',
    available,
  };
}

export async function setOpenWithMenu(enabled: boolean) {
  if (!shellMenuAvailable()) {
    writeSetting('open-with-menu', enabled ? '1' : '0');
    return { enabled, available: false };
  }
  await applyShellMenu(process.execPath, enabled);
  writeSetting('open-with-menu', enabled ? '1' : '0');
  return { enabled, available: true };
}
