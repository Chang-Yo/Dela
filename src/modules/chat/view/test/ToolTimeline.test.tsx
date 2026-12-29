// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentToolResult } from '../../../../core/protocol/agent';
import { ReplyTrace } from '../ToolTimeline';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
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
  vi.unstubAllGlobals();
});

it('展开工具组且处于 Thinking 时，顶部显示已完成摘要、底部显示 Thinking，新工具进入后立即替换', async () => {
  const first: AgentToolResult = {
    id: 'call-1',
    name: 'bash',
    input: { command: 'ls' },
    startedAt: 1,
    finishedAt: 2,
  };
  const render = (results: AgentToolResult[], thinking: boolean) =>
    act(async () =>
      root.render(<ReplyTrace live parts={[{ type: 'tools', results }]} thinking={thinking} />),
    );

  await render([first], true);
  const toggle = host.querySelector<HTMLButtonElement>('[data-trace-toggle]')!;
  // 折叠态顶部显示 Thinking。
  expect(toggle.textContent).toContain('Thinking');

  // 展开态顶部显示已完成步骤摘要，底部独立显示 Thinking 状态行。
  await act(async () => toggle.click());
  expect(toggle.textContent).not.toContain('Thinking');
  expect(toggle.textContent).toContain('运行 ls');
  const status = host.querySelector('[role="status"]');
  expect(status?.textContent).toBe('Thinking');

  // 新工具开始调用后，底部 Thinking 被新工具行直接替换。
  const next: AgentToolResult = {
    id: 'call-2',
    name: 'read',
    input: { path: 'README.md' },
    startedAt: 3,
  };
  await render([first, next], false);
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.querySelectorAll('[data-slot="tool-step"]')).toHaveLength(2);
  expect(host.textContent).toContain('README.md');
});
