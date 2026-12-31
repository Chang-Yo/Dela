// @vitest-environment jsdom
import { act, Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UpdateSnapshot } from '../../contract';

const bridge = vi.hoisted(() => {
  const procedures = new Map<string, () => Promise<unknown>>();
  const dela = {
    bridge: {
      invoke: async (channel: string) => procedures.get(channel)?.(),
      subscribe: () => () => {},
    },
  } as unknown as NonNullable<typeof window.dela>;
  window.dela = dela;
  return { procedures, dela };
});
import { UpdateControl } from '../UpdateControl';
import { UpdatePrompt } from '../UpdatePrompt';
import { ReleaseNotesDialog } from '../ReleaseNotesGate';
import { lastSeenKey } from '../pending';
import { useUpdateState } from '../update';

const readyState: UpdateSnapshot = {
  revision: 1,
  phase: 'ready',
  currentVersion: '1.0.0',
  version: '1.0.1',
  progress: 1,
  transferred: 0,
  total: null,
  checkedAt: null,
  reason: null,
  detail: null,
  failedAt: null,
};

let container: HTMLDivElement;
let root: Root;

function button(text: string): HTMLButtonElement {
  const element = [...document.body.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === text,
  );
  if (!element) throw new Error(`Missing button: ${text}`);
  return element;
}

async function show(snapshot: UpdateSnapshot | null) {
  await act(async () => {
    useUpdateState.setState({ snapshot });
    root.render(<UpdatePrompt />);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  for (const name of ['state', 'check', 'download', 'install', 'deferInstall'])
    bridge.procedures.set(`update:${name}`, async () => readyState);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  useUpdateState.setState({ snapshot: null, preparingInstall: false, dismissedVersion: null });
  bridge.procedures.clear();
  localStorage.removeItem(lastSeenKey);
  window.dela = bridge.dela;
  vi.unstubAllGlobals();
});

it('更新日志按需加载时只在弹窗出现在页面后记为已读，重启不再弹出', async () => {
  window.dela = { ...bridge.dela, version: '3.7.4' };
  localStorage.setItem(lastSeenKey, '3.7.2');
  const setItem = Storage.prototype.setItem;
  const writes: boolean[] = [];
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (key === lastSeenKey) writes.push(!!document.querySelector('[role="dialog"]'));
    setItem.call(this, key, value);
  });
  const launch = (key: number) => (
    <Suspense key={key} fallback={null}>
      <ReleaseNotesDialog />
    </Suspense>
  );
  try {
    await act(async () => root.render(launch(1)));
    await act(async () => vi.dynamicImportSettled());
    expect(writes).toEqual([true]);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(localStorage.getItem(lastSeenKey)).toBe('3.7.4');
    await act(async () => root.render(launch(2)));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    spy.mockRestore();
  }
});

it('检查中、已是最新和下载中都不弹窗', async () => {
  const quiet = ['idle', 'checking', 'up-to-date', 'downloading'];
  for (const phase of quiet) {
    await show({ ...readyState, phase } as UpdateSnapshot);
    expect(document.body.querySelector('[role="dialog"]'), phase).toBeNull();
  }
});

it('稍后更新只跳过同一版本，发现下一版时仍可选择立即更新', async () => {
  const available: UpdateSnapshot = { ...readyState, phase: 'available', progress: 0 };
  const next = { ...readyState, version: '1.0.2', revision: 2 };
  const download = vi.fn(async () => next);
  bridge.procedures.set('update:download', download);

  await show(available);
  await act(async () => button('稍后更新').click());
  await show(available);
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  expect(download).not.toHaveBeenCalled();

  await show({ ...available, version: next.version });
  await act(async () => button('下载更新').click());
  expect(download).toHaveBeenCalledOnce();
});

it('答过就不再出现，但下一版下载完会重新问', async () => {
  await show(readyState);
  await act(async () => button('下次启动时提醒').click());
  await show(readyState);
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();

  await show({ ...readyState, phase: 'downloading', progress: 0.5 });
  await show({ ...readyState, version: '1.0.2' });
  expect(document.body.textContent).toContain('1.0.2');
});

it('安装失败后可反馈到 GitHub，也可手动安装', async () => {
  const openDownloadPage = vi.fn(async () => {});
  bridge.procedures.set('update:openDownloadPage', openDownloadPage);
  await act(async () => {
    useUpdateState.setState({ snapshot: { ...readyState, phase: 'error', failedAt: 'install' } });
    root.render(<UpdateControl />);
  });
  const link = container.querySelector('a');
  expect(link?.href).toBe('https://github.com/Chang-Yo/Dela/issues/new?template=bug_report.yml');
  expect(link?.target).toBe('_blank');
  await act(async () => button('手动安装').click());
  expect(openDownloadPage).toHaveBeenCalledOnce();
});

it('保存与安装期间保持模态锁，Esc 不能解除', async () => {
  await show(readyState);
  await act(async () => useUpdateState.setState({ preparingInstall: true }));
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.querySelectorAll('[role="dialog"] button')).toHaveLength(0);
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  await show({ ...readyState, phase: 'installing' });
  await act(async () => useUpdateState.setState({ preparingInstall: false }));
  const progress = document.querySelector('[role="dialog"] [role="progressbar"]');
  expect(progress).not.toBeNull();
  expect(progress?.hasAttribute('aria-valuenow')).toBe(false);
  expect(document.querySelectorAll('[role="dialog"] button')).toHaveLength(0);
  await show({ ...readyState, phase: 'error', failedAt: 'install' });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
