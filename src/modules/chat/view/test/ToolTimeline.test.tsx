// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentToolResult } from '../../../../core/protocol/agent';
import { ReplyTrace } from '../ToolTimeline';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-29T12:00:00Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('展开工具组且处于 Thinking 时显示耗时，折叠态不显示时间，新工具进入后立即替换', async () => {
  const base = Date.now();
  const first: AgentToolResult = {
    id: 'call-1',
    name: 'bash',
    input: { command: 'ls' },
    startedAt: base - 1000,
    finishedAt: base,
  };
  const render = (results: AgentToolResult[], thinking: boolean) =>
    act(async () =>
      root.render(<ReplyTrace live parts={[{ type: 'tools', results }]} thinking={thinking} />),
    );

  await render([first], true);
  const toggle = host.querySelector<HTMLButtonElement>('[data-trace-toggle]')!;
  // 折叠态只显示 Thinking，不显示时间。
  await act(async () => {
    vi.advanceTimersByTime(22_000);
  });
  expect(toggle.textContent).toBe('Thinking');
  expect(host.querySelector('[role="status"]')).toBeNull();

  // 展开态顶部显示已完成步骤摘要，底部显示 Thinking 耗时并每秒递增。
  await act(async () => toggle.click());
  expect(toggle.textContent).not.toContain('Thinking');
  expect(toggle.textContent).toContain('运行 ls');
  const status = host.querySelector('[role="status"]');
  expect(status?.textContent).toContain('Thinking for');
  expect(status?.textContent).toContain('22s');

  await act(async () => {
    vi.advanceTimersByTime(1000);
  });
  expect(host.querySelector('[role="status"]')?.textContent).toContain('23s');

  // 再次折叠时不显示时间。
  await act(async () => toggle.click());
  expect(toggle.textContent).toBe('Thinking');
  expect(host.querySelector('[role="status"]')).toBeNull();

  // 重新展开后新工具开始调用，底部 Thinking 被新工具行直接替换。
  await act(async () => toggle.click());
  const next: AgentToolResult = {
    id: 'call-2',
    name: 'read',
    input: { path: 'README.md' },
    startedAt: Date.now(),
  };
  await render([first, next], false);
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.querySelectorAll('[data-slot="tool-step"]')).toHaveLength(2);
  expect(host.textContent).toContain('README.md');
});
