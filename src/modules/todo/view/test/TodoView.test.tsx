// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoItem, TodoSaveInput, TodoState } from '../../contract';
import { useTodoPreferences } from '../preferences';

// 契约客户端在模块加载时取 bridge，须先于导入视图装好。
const api = vi.hoisted(() => {
  const handlers: Record<string, (input: unknown) => Promise<unknown>> = {};
  window.dela = {
    bridge: {
      invoke: (channel: string, input: unknown) => handlers[channel.slice('todo:'.length)]!(input),
      subscribe: () => () => {},
    },
  } as unknown as NonNullable<typeof window.dela>;
  return handlers;
});
import { TodoView } from '../TodoView';

const dueAt = new Date(2026, 9, 21, 23, 59).toISOString();
const items: TodoItem[] = [
  {
    id: 'personal:1',
    source: 'personal',
    title: '有截止日期待办',
    notes: '',
    time: { kind: 'due', at: dueAt },
    status: 'open',
    completedAt: null,
    readAt: null,
    createdAt: dueAt,
  },
];
const state: TodoState = { items, sources: [], syncing: false };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // Radix 的 Checkbox、Switch 要量尺寸；jsdom 没有 ResizeObserver。
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  localStorage.clear();
  useTodoPreferences.setState({ showCompleted: true });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  for (const name of ['state', 'markRead', 'refresh', 'save', 'remove'])
    api[name] = vi.fn(async () => state);
});

const view = () => (
  <QueryClientProvider client={new QueryClient()}>
    <TodoView target={{}} />
  </QueryClientProvider>
);

async function renderView() {
  await act(async () => root.render(view()));
  await vi.waitFor(() => expect(host.textContent).not.toContain('正在加载'));
}

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('TODO 视图', () => {
  it('新建待办保存时不会默认成已经过去的截止时间', async () => {
    const save = vi.fn(async (_input: unknown) => state);
    api.save = save;
    await renderView();
    await act(async () => {
      [...host.querySelectorAll('button')]
        .find((button) => button.textContent?.includes('新建待办'))!
        .click();
    });

    const titleInput = host.querySelector<HTMLInputElement>(
      'input[placeholder="例如：准备小组展示"]',
    )!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(titleInput, '测试待办');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      [...host.querySelectorAll('button')]
        .find((button) => button.textContent?.trim() === '保存')!
        .click();
    });

    expect(save).toHaveBeenCalled();
    const saved = save.mock.calls[0]![0] as TodoSaveInput;
    expect(saved.time).toMatchObject({ kind: 'due' });
    expect(saved.time?.kind === 'due' && Date.parse(saved.time.at) >= Date.now()).toBe(true);
  });

  it('个人待办的详情左下角可标记完成，学校待办没有该入口', async () => {
    const save = vi.fn(async (_input: unknown) => state);
    api.save = save;
    const at = new Date().toISOString();
    const item = (id: string, source: string, title: string): TodoItem => ({
      id,
      source,
      title,
      notes: '',
      time: { kind: 'due', at },
      status: 'open',
      completedAt: null,
      readAt: null,
      createdAt: at,
    });
    const personalItem = item('personal:1', 'personal', '测试待办');
    const schoolItem = item('canvas:1', 'canvas', '课程作业');
    api.state = vi.fn(async () => ({
      items: [personalItem, schoolItem],
      sources: [],
      syncing: false,
    }));
    await renderView();

    const chip = (title: string) =>
      host.querySelector<HTMLButtonElement>(`button[aria-label^="打开 ${title}"]`)!;
    await act(async () => chip('测试待办').click());
    await act(async () => {
      [...host.querySelectorAll('button')]
        .find((button) => button.textContent?.includes('标记为完成'))!
        .click();
    });
    expect(save).toHaveBeenCalledWith({ id: 'personal:1', title: '测试待办', completed: true });

    await act(async () => chip('课程作业').click());
    expect(host.textContent).not.toContain('标记为完成');
  });
});
