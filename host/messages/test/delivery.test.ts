import { expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '@dela-agent/harness/testing';
import {
  messagesModule,
  onNotificationArrival,
  registerNoticeSource,
  refreshMessages,
  systemNotifyItem,
  systemNotifyToast,
} from '..';

it('without an inbox only polls subscribed sources, still sends task alerts and delivers events', async () => {
  const show = vi.fn();
  provideTestHostPorts({ notifier: { show, notifyRunFinished: vi.fn() } });
  const notice = { id: 'first:1', source: 'first', href: {}, title: '来信' };
  const first = vi.fn(async () => systemNotifyItem(notice, '内容'));
  const second = vi.fn(async () => {});
  for (const [id, refresh] of [
    ['first', first],
    ['second', second],
  ] as const) {
    registerNoticeSource({
      id,
      account: () => 'account',
      refresh,
      link: () => ({ target: { url: 'https://example.org' } }),
    });
  }
  vi.useFakeTimers();
  const inactive = messagesModule.start?.();
  try {
    await vi.advanceTimersByTimeAsync(120000);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
  } finally {
    inactive?.();
    vi.useRealTimers();
  }
  const listener = vi.fn();
  const selected = vi.fn(() => ['first']);
  const unsubscribe = onNotificationArrival(listener, selected);
  vi.useFakeTimers();
  const stop = messagesModule.start?.();
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(listener).toHaveBeenCalledWith(notice, '内容');
    expect(show).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    selected.mockReturnValue([]);
    await vi.advanceTimersByTimeAsync(120000);
    expect(first).toHaveBeenCalledTimes(1);
    systemNotifyToast('任务完成', '会话');
    expect(show).toHaveBeenCalledWith('任务完成', '会话');
  } finally {
    stop?.();
    vi.useRealTimers();
    unsubscribe();
  }
});

it('refreshes independently registered apps and coalesces duplicate requests for the same account', async () => {
  const controller = new AbortController();
  let release!: () => void;
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = vi.fn(() => slow);
  const second = vi.fn(async () => {});
  for (const [id, refresh] of [
    ['provider-a', first],
    ['provider-b', second],
  ] as const) {
    registerNoticeSource({ id, account: () => id, refresh, link: () => null }, controller.signal);
  }
  try {
    const pending = refreshMessages(false, ['provider-a']);
    const duplicate = refreshMessages(false, ['provider-a']);
    const next = refreshMessages(false, ['provider-b']);
    await Promise.resolve();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([pending, duplicate, next]);
    await refreshMessages(true, ['provider-b']);
    expect(second).toHaveBeenLastCalledWith('provider-b', true);
    expect(second).toHaveBeenCalledTimes(2);
  } finally {
    release();
    controller.abort();
  }
});
