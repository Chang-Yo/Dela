import { afterEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ shell: { openExternal: vi.fn() } }));
vi.mock('../../../../core/remote/helper', () => ({
  helperSession: () => ({ listPorts: async () => [{ port: 3000 }] }),
  openPortTunnel: vi.fn(),
}));

import { shell } from 'electron';
import { openPortTunnel } from '../../../../core/remote/helper';
import { closeAllPortTunnels, closeRemotePort, openRemotePort, remotePortsState } from '../ports';

const target = { host: 'test-host' };

afterEach(() => {
  closeAllPortTunnels();
  vi.resetAllMocks();
});

it('复用正常连接，SSH 退出后清理记录并在下次打开时重建', async () => {
  const open = vi.mocked(openPortTunnel);
  open.mockResolvedValueOnce({ localPort: 41001, close: vi.fn() });
  open.mockResolvedValueOnce({ localPort: 41002, close: vi.fn() });
  expect(await openRemotePort(target, 3000)).toBe(41001);
  expect(await openRemotePort(target, 3000)).toBe(41001);
  expect(open).toHaveBeenCalledTimes(1);
  open.mock.calls[0]![2]();
  expect((await remotePortsState(target)).tunnels).toEqual([]);
  expect(await openRemotePort(target, 3000)).toBe(41002);
  expect(shell.openExternal).toHaveBeenLastCalledWith('http://127.0.0.1:41002');
});

it('停止后立即重新打开，旧进程退出不会移除新连接', async () => {
  const open = vi.mocked(openPortTunnel);
  const close = vi.fn();
  open.mockResolvedValueOnce({ localPort: 41001, close });
  open.mockResolvedValueOnce({ localPort: 41002, close: vi.fn() });
  await openRemotePort(target, 3000);
  closeRemotePort(target, 3000);
  expect(close).toHaveBeenCalledOnce();
  await openRemotePort(target, 3000);
  open.mock.calls[0]![2]();
  expect((await remotePortsState(target)).tunnels).toEqual([
    { remotePort: 3000, localPort: 41002 },
  ]);
});

it('连接失败传回错误，下次打开可以重新尝试', async () => {
  const open = vi.mocked(openPortTunnel);
  open.mockRejectedValueOnce(new Error('无法连接远端'));
  open.mockResolvedValueOnce({ localPort: 41002, close: vi.fn() });
  await expect(openRemotePort(target, 3000)).rejects.toThrow('无法连接远端');
  expect(shell.openExternal).not.toHaveBeenCalled();
  expect((await remotePortsState(target)).tunnels).toEqual([]);
  expect(await openRemotePort(target, 3000)).toBe(41002);
});
