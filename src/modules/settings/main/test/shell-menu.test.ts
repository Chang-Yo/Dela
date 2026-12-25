import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  packaged: true,
  save: vi.fn(),
  reg: vi.fn(),
}));
vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return state.packaged;
    },
  },
}));
vi.mock('node:child_process', () => ({ execFile: state.reg }));
vi.mock('../prefs', () => ({ readSetting: () => undefined, writeSetting: state.save }));
import {
  openWithMenu,
  setOpenWithMenu,
  shellMenuDeleteCommands,
  shellMenuInstallCommands,
  shellMenuKeys,
  shellMenuQueryCommands,
  shellMenuTitle,
} from '../shell-menu';

const registry = new Map<string, boolean>();

function fakeReg(
  _file: string,
  args: string[],
  _options: unknown,
  callback: (error: Error | null) => void,
): void {
  const [action, key] = args;
  if (action === 'query') callback(registry.has(key!) ? null : new Error('找不到注册表项'));
  else if (action === 'delete') {
    for (const existing of registry.keys())
      if (existing === key || existing.startsWith(`${key}\\`)) registry.delete(existing);
    callback(null);
  } else {
    registry.set(key!, true);
    callback(null);
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  registry.clear();
  state.packaged = true;
  state.reg.mockImplementation(fakeReg);
  vi.stubGlobal('process', { ...process, platform: 'win32' });
});

afterEach(() => vi.unstubAllGlobals());

describe('shell 菜单命令构造', () => {
  it('文件夹与「所有文件」各写菜单文字、图标和 command，路径带空格也引号包住', () => {
    const exe = 'C:\\Program Files\\Dela\\Dela.exe';
    const commands = shellMenuInstallCommands(exe);
    expect(commands).toHaveLength(6);
    expect(commands).toContainEqual([
      'add',
      'HKCU\\Software\\Classes\\Directory\\shell\\Dela',
      '/ve',
      '/d',
      shellMenuTitle,
      '/f',
    ]);
    expect(commands).toContainEqual([
      'add',
      'HKCU\\Software\\Classes\\*\\shell\\Dela',
      '/v',
      'Icon',
      '/d',
      exe,
      '/f',
    ]);
    for (const key of shellMenuKeys)
      expect(commands).toContainEqual([
        'add',
        `${key}\\command`,
        '/ve',
        '/d',
        `"${exe}" "%1"`,
        '/f',
      ]);
  });

  it('读写都只落在 HKCU 用户级键，不需要管理员权限', () => {
    const all = [
      ...shellMenuInstallCommands('C:\\Dela\\Dela.exe'),
      ...shellMenuDeleteCommands(),
      ...shellMenuQueryCommands(),
    ];
    for (const command of all)
      expect(command[1]!.startsWith('HKCU\\Software\\Classes\\')).toBe(true);
  });
});

describe('开关与注册表联动', () => {
  it('打包版 Windows 开启后实际写入注册表，读取以注册表为准', async () => {
    expect(await openWithMenu()).toEqual({ enabled: false, available: true });
    expect(await setOpenWithMenu(true)).toEqual({ enabled: true, available: true });
    expect(shellMenuKeys.every((key) => registry.has(key))).toBe(true);
    expect(state.save).toHaveBeenCalledWith('open-with-menu', '1');
    expect(await openWithMenu()).toEqual({ enabled: true, available: true });
  });

  it('关闭时删掉两个键，复核为关后才记账', async () => {
    await setOpenWithMenu(true);
    expect(await setOpenWithMenu(false)).toEqual({ enabled: false, available: true });
    expect([...registry.keys()]).toEqual([]);
    expect(state.save).toHaveBeenLastCalledWith('open-with-menu', '0');
    expect(await openWithMenu()).toEqual({ enabled: false, available: true });
  });

  it('删除没生效（例如被策略拦住）时报错而不谎报成功', async () => {
    registry.set(shellMenuKeys[0], true);
    registry.set(shellMenuKeys[1], true);
    state.reg.mockImplementation((_file, args, _options, callback) => {
      callback(args[0] === 'delete' ? new Error('拒绝访问') : null);
    });
    await expect(setOpenWithMenu(false)).rejects.toThrow('移除右键菜单失败，请重试。');
    expect(state.save).not.toHaveBeenCalled();
  });

  it('开发运行与 mac 不碰注册表，只记偏好且开关不可用', async () => {
    state.packaged = false;
    expect(await setOpenWithMenu(true)).toEqual({ enabled: true, available: false });
    expect(state.reg).not.toHaveBeenCalled();
    expect(state.save).toHaveBeenCalledWith('open-with-menu', '1');
    expect(await openWithMenu()).toEqual({ enabled: false, available: false });

    state.packaged = true;
    vi.stubGlobal('process', { ...process, platform: 'darwin' });
    expect(await setOpenWithMenu(true)).toEqual({ enabled: true, available: false });
    expect(state.reg).not.toHaveBeenCalled();
  });
});
