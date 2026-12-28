import { ipcMain } from 'electron';
import { createLogger } from '../../core/observability';
import { hostPorts } from '../../core/ports';
import {
  channelsOf,
  eventChannelsOf,
  type ChannelManifest,
  type Contract,
} from '../../core/protocol/contract';
import { checkWorkspaceSender } from './window';
import type { ModuleDefinition } from '../module';

const ipcLog = createLogger('ipc');
const SLOW_IPC_MS = 1000;

export async function observedIpcCall<T>(
  channel: string,
  operation: () => T | Promise<T>,
  logOk = false,
): Promise<T> {
  const startedAt = Date.now();
  try {
    const result = await operation();
    const durationMs = Date.now() - startedAt;
    if (durationMs >= SLOW_IPC_MS) ipcLog.warn('call.slow', { durationMs, data: { channel } });
    else if (logOk) ipcLog.debug('call.ok', { durationMs, data: { channel } });
    return result;
  } catch (error) {
    ipcLog.error('call.failed', { durationMs: Date.now() - startedAt, data: { channel }, error });
    throw error;
  }
}

/** 模块的契约通道只认应用主框架，入参经契约 schema 校验后才交给模块。 */
export function registerModuleIpc(modules: ModuleDefinition[], coreContracts: Contract[]): void {
  ipcMain.handle('contract:subscribe', (event) => {
    checkWorkspaceSender(event);
    hostPorts().broadcaster.subscribe(event.sender);
  });
  for (const { ipc } of modules) {
    if (!ipc) continue;
    for (const name of Object.keys(ipc.contract.procedures)) {
      const channel = `${ipc.contract.namespace}:${name}`;
      ipcMain.handle(channel, (event, input: unknown) => {
        checkWorkspaceSender(event);
        return observedIpcCall(channel, () => ipc.call(name, input));
      });
    }
  }
  const contracts = [
    ...coreContracts,
    ...modules.flatMap(({ ipc }) => (ipc ? [ipc.contract] : [])),
  ];
  const manifest: ChannelManifest = {
    channels: contracts.flatMap(channelsOf),
    events: contracts.flatMap(eventChannelsOf),
  };
  // preload 用 sendSync 等这份名单，拒绝时也要回复，否则页面一直卡住。
  ipcMain.on('contract:manifest', (event) => {
    try {
      checkWorkspaceSender(event);
      event.returnValue = manifest;
    } catch {
      event.returnValue = { channels: [], events: [] } satisfies ChannelManifest;
    }
  });
}
