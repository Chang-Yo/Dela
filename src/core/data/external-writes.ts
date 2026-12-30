// 内置 MCP 服务在独立进程里写同一个 dela.db，主进程的内存状态和界面不会自动知道。
// SQLite 的 data_version 只在“别的连接”提交后变化：主进程轮询它，察觉外部写入后通知各模块重新发布状态。
import { hostPorts } from '../ports';

const POLL_MS = 1000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let lastVersion: number | undefined;

function dataVersion(): number | undefined {
  try {
    const row = hostPorts().database().prepare('PRAGMA data_version').get() as
      | { data_version: number }
      | undefined;
    return row?.data_version;
  } catch {
    // 退出或切换数据目录时连接可能已关闭，下一轮再读。
    return undefined;
  }
}

export function checkExternalWrites(): void {
  const version = dataVersion();
  if (version === undefined) return;
  const changed = lastVersion !== undefined && version !== lastVersion;
  lastVersion = version;
  if (!changed) return;
  for (const listener of listeners)
    try {
      listener();
    } catch (error) {
      console.error('External write listener failed', error);
    }
}

/** 订阅其他进程对 dela.db 的写入；返回取消订阅的函数。本进程自己的写入不会触发。 */
export function onExternalWrites(listener: () => void): () => void {
  listeners.add(listener);
  lastVersion ??= dataVersion();
  if (!timer) {
    timer = setInterval(checkExternalWrites, POLL_MS);
    timer.unref?.();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearInterval(timer);
    timer = undefined;
    lastVersion = undefined;
  };
}
