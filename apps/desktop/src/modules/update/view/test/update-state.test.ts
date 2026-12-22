// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateSnapshot } from '../../contract';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@dela-internal/components/toaster', () => ({ showToast: toast }));

const base: UpdateSnapshot = {
  revision: 0,
  phase: 'idle',
  currentVersion: '1.0.0',
  version: null,
  progress: 0,
  transferred: 0,
  total: null,
  checkedAt: null,
  reason: null,
  detail: null,
  failedAt: null,
};

const available: UpdateSnapshot = { ...base, revision: 1, phase: 'available', version: '1.0.1' };
const downloading: UpdateSnapshot = {
  ...available,
  revision: 2,
  phase: 'downloading',
  progress: 1,
};
const ready: UpdateSnapshot = { ...downloading, revision: 3, phase: 'ready' };

const harness = vi.hoisted(() => {
  const state = {
    listeners: [] as ((snapshot: unknown) => void)[],
    procedures: {} as Record<string, () => Promise<unknown>>,
  };
  const bridge = {
    invoke: (channel: string) => state.procedures[channel]!(),
    subscribe: (channel: string, listener: (snapshot: unknown) => void) => {
      if (channel === 'update:state') state.listeners.push(listener);
      return () => {};
    },
  };
  window.dela = { bridge } as unknown as NonNullable<typeof window.dela>;
  return { state, bridge };
});

import { runUpdateAction, startUpdateMirror, updateView, useUpdateState } from '../update';

const getState = vi.fn<() => Promise<UpdateSnapshot>>();

function push(snapshot: UpdateSnapshot) {
  for (const listener of harness.state.listeners) listener(snapshot);
}

beforeEach(() => {
  toast.mockClear();
  harness.state.listeners = [];
  getState.mockReset().mockResolvedValue(base);
  harness.state.procedures = {
    'update:state': getState,
    'update:check': async () => base,
    'update:download': async () => base,
    'update:install': async () => base,
    'update:openDownloadPage': async () => {},
  };
  window.dela = { bridge: harness.bridge } as unknown as NonNullable<typeof window.dela>;
  useUpdateState.setState({ snapshot: null, preparingInstall: false, dismissedVersion: null });
});

describe('useUpdateState', () => {
  it('迟到的初始下载快照不能覆盖已经推送的 ready 状态', async () => {
    let resolve!: (snapshot: UpdateSnapshot) => void;
    getState.mockReturnValue(
      new Promise<UpdateSnapshot>((done) => {
        resolve = done;
      }),
    );
    startUpdateMirror();
    push(ready);
    resolve(downloading);
    await Promise.resolve();
    expect(useUpdateState.getState().snapshot).toEqual(ready);
  });

  it('稍后手动下载只在开始时通知一次，完成后仍会提示安装', () => {
    startUpdateMirror();
    push(available);
    useUpdateState.setState({ dismissedVersion: available.version });
    push({ ...downloading, progress: 0 });
    expect(toast).toHaveBeenCalledOnce();
    push({ ...downloading, revision: 3 });
    push({ ...ready, revision: 4 });
    expect(toast).toHaveBeenCalledOnce();
    expect(useUpdateState.getState().dismissedVersion).toBeNull();
  });

  it('下载回执补齐漏掉的推送，迟到的回执和进度不能覆盖安装状态', async () => {
    startUpdateMirror();
    harness.state.procedures['update:download'] = async () => ready;
    push(downloading);
    expect(await runUpdateAction('download')).toBe(true);
    expect(useUpdateState.getState().snapshot).toEqual(ready);
    push({ ...ready, revision: 4, phase: 'installing' });
    push(downloading);
    await runUpdateAction('download');
    expect(useUpdateState.getState().snapshot?.phase).toBe('installing');
  });

  it('安装器异步失败时提示手动安装，重复广播不重复提示', async () => {
    startUpdateMirror();
    await vi.waitFor(() => expect(useUpdateState.getState().snapshot).toEqual(base));
    const failure: UpdateSnapshot = {
      ...base,
      revision: 1,
      phase: 'error',
      failedAt: 'install',
      reason: 'failed',
    };
    push(failure);
    push({ ...failure });
    expect(toast).toHaveBeenCalledTimes(1);
    expect(updateView(failure).button?.action).toBe('openDownloadPage');
  });
});
