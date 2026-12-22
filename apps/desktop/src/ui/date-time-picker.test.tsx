// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DatePicker } from '@kynthos/ui/DatePicker';
import { TimePicker } from '@kynthos/ui/TimePicker';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(node: React.ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await act(async () => host.querySelector('button')!.click());
  return async () => {
    await act(async () => root.unmount());
    host.remove();
  };
}

it('日期选择器换日期时保留原来的时分', async () => {
  const onValueChange = vi.fn();
  const cleanup = await render(
    <DatePicker
      locale="zh-CN"
      calendarLabel="选择日期"
      onValueChange={onValueChange}
      value={new Date(2026, 10, 21, 23, 59)}
    />,
  );
  await act(async () =>
    document.querySelector<HTMLButtonElement>('button[data-date="2026-11-25"]')!.click(),
  );
  expect(onValueChange).toHaveBeenCalledWith(new Date(2026, 10, 25, 23, 59));
  await cleanup();
});

it('时间选择器的列首尾相接，越过 23 点或 59 分不改日期', async () => {
  const onValueChange = vi.fn();
  const cleanup = await render(
    <TimePicker onValueChange={onValueChange} value={new Date(2026, 10, 21, 23, 59)} />,
  );
  const column = (label: string) =>
    document.querySelector<HTMLElement>(`[role="spinbutton"][aria-label="${label}"]`)!;
  await act(async () =>
    column('Hours').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })),
  );
  expect(onValueChange).toHaveBeenLastCalledWith(new Date(2026, 10, 21, 0, 59));
  await act(async () =>
    column('Minutes').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true })),
  );
  expect(onValueChange).toHaveBeenLastCalledWith(new Date(2026, 10, 21, 23, 0));
  await cleanup();
});
