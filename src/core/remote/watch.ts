/** 远端目录 watch：渲染端交上展开的远端目录，换成 helper 的监视集合，事件转成 notifyRemoteChange。
 * 只监视展开的目录、不递归（大仓库递归要几千个 inotify watch）；通道重连后重报集合并让目录树整片重读。 */
import { notifyRemoteChange } from './events';
import { helperSession, type HelperSession, type WatchEvent } from './helper';
import { targetKey, type RemoteTarget } from './transport';
import { createLogger } from '../observability';

const watchLog = createLogger('remote.watch');

export interface RemoteWatchInput {
  projectId: string;
  target: RemoteTarget;
  root: string;
  paths: string[];
}

interface WatchSet extends RemoteWatchInput {
  targetKey: string;
}

/** 流断开后的退避：通道在重连时 watchEvents 会排队等它回来，这里只防不可用时空转。 */
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

const desired = new Map<string, WatchSet>();
const streams = new Map<string, { target: RemoteTarget; controller: AbortController }>();

function setsOf(key: string): WatchSet[] {
  return [...desired.values()].filter((set) => set.targetKey === key);
}

function handleEvent(key: string, event: WatchEvent): void {
  if (event.type === 'change') {
    for (const path of event.paths) notifyRemoteChange(path);
    return;
  }
  watchLog.debug('watch.reset', { data: { id: event.id, reason: event.reason } });
  const affected = event.id === '*' ? setsOf(key) : [desired.get(event.id)];
  for (const set of affected) if (set) for (const path of set.paths) notifyRemoteChange(path);
}

async function apply(session: HelperSession, set: WatchSet): Promise<number> {
  const { watching, skipped } = await session.setWatch(set.projectId, set.paths);
  if (skipped.length)
    watchLog.warn('watch.skipped', {
      data: {
        projectId: set.projectId,
        host: set.target.host,
        skippedCount: skipped.length,
        skipped,
      },
    });
  return watching;
}

async function runStream(key: string, target: RemoteTarget, signal: AbortSignal): Promise<void> {
  let backoff = RECONNECT_MIN_MS;
  let connected = false;
  while (!signal.aborted) {
    const session = helperSession(target);
    for (const set of setsOf(key)) await apply(session, set).catch(() => {});
    if (connected)
      for (const set of setsOf(key)) for (const path of set.paths) notifyRemoteChange(path);
    connected = true;
    try {
      await session.watchEvents((event) => handleEvent(key, event), signal);
      backoff = RECONNECT_MIN_MS;
    } catch (error) {
      if (!signal.aborted)
        watchLog.warn('watch.stream_error', {
          data: { host: target.host, backoffMs: backoff },
          error,
        });
    }
    if (signal.aborted) break;
    await new Promise((resolve) => setTimeout(resolve, backoff));
    backoff = Math.min(backoff * 2, RECONNECT_MAX_MS);
  }
}

function stopStream(key: string): void {
  const stream = streams.get(key);
  if (!stream) return;
  streams.delete(key);
  stream.controller.abort();
}

export function syncRemoteWatch(target: RemoteTarget): void {
  const key = targetKey(target);
  if (streams.has(key) || !setsOf(key).length) return;
  const controller = new AbortController();
  streams.set(key, { target, controller });
  void runStream(key, target, controller.signal).catch((error: unknown) => {
    watchLog.warn('watch.loop_exit', { data: { host: target.host }, error });
  });
}

export async function watchRemoteProject(input: RemoteWatchInput): Promise<{ watching: number }> {
  if (!input.paths.length) {
    await unwatchRemoteProject(input.projectId);
    return { watching: 0 };
  }
  desired.set(input.projectId, { ...input, targetKey: targetKey(input.target) });
  syncRemoteWatch(input.target);
  const set = desired.get(input.projectId);
  return { watching: set ? await apply(helperSession(input.target), set).catch(() => 0) : 0 };
}

export async function unwatchRemoteProject(projectId: string): Promise<void> {
  const set = desired.get(projectId);
  if (!set) return;
  desired.delete(projectId);
  await helperSession(set.target)
    .clearWatch(projectId)
    .catch(() => {});
  if (!setsOf(set.targetKey).length) stopStream(set.targetKey);
}

export function closeRemoteWatch(): void {
  for (const key of [...streams.keys()]) stopStream(key);
  desired.clear();
}
