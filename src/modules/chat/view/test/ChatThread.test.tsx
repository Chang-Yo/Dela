// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkspaceChat } from '../../../../core/protocol/agent';
import { ChatThread } from '../ChatThread';

// jsdom 不排版：Markdown 渲染与改动卡片换成占位，尺寸与滚动边界用最小桩。
vi.mock('../markdown', () => ({
  ChatMarkdown: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock('../../../../ui/hooks/use-media-query', () => ({ useMediaQuery: () => true }));
vi.mock('../TurnChangesCard', () => ({
  TurnChangesCard: ({ turnId }: { turnId: string }) => <div data-turn-card={turnId} />,
}));

let host: HTMLDivElement;
let root: Root;

const chat: WorkspaceChat = {
  sessionId: 'test-session',
  projectId: null,
  cwd: null,
  running: true,
  configured: true,
  providerId: null,
  providerName: null,
  model: 'test-model',
  modelUnavailable: false,
  effortLevels: [],
  effort: null,
  messages: [
    { role: 'user', content: '检查滚动' },
    { role: 'assistant', content: '正在回答', startedAt: 1 },
  ],
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  HTMLElement.prototype.scrollTo = () => {};
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollTo;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('历史按提问定位，跳过压缩提示和扩展消息，只有附件的提问也能跳转', async () => {
  await act(async () =>
    root.render(
      <ChatThread
        chat={{
          ...chat,
          running: false,
          messages: [
            ...chat.messages,
            { role: 'assistant', content: '', compacted: true },
            { role: 'assistant', content: '提示', extension: { customType: 'note' } },
            { role: 'user', content: '', attachments: [{ name: '讲义.pdf' }] },
          ],
        }}
      />,
    ),
  );
  const ticks = host.querySelectorAll<HTMLButtonElement>('nav button');
  expect(ticks).toHaveLength(2);
  const target = host.querySelectorAll<HTMLElement>('[data-chat-question]')[1]!;
  const jump = vi.fn();
  target.scrollIntoView = jump;
  await act(async () => {
    ticks[0]!.focus();
    ticks[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
  expect(document.activeElement).toBe(ticks[1]);
  expect(jump).not.toHaveBeenCalled();
  await act(async () => ticks[1]!.click());
  expect(jump).toHaveBeenCalledOnce();
});

const longChat: WorkspaceChat = {
  ...chat,
  running: false,
  messages: Array.from({ length: 80 }, (_, i) => [
    { role: 'user' as const, content: `提问${i}` },
    { role: 'assistant' as const, content: `回复${i}`, startedAt: i },
  ]).flat(),
};

it('长对话能从刻度跳到尚未显示的提问，移出阅读区后仍可再次定位', async () => {
  type Entry = Pick<IntersectionObserverEntry, 'target' | 'isIntersecting' | 'boundingClientRect'>;
  let notify: (entries: Entry[]) => void;
  const observed = new Set<Element>();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: typeof notify) {
        notify = callback;
      }
      observe(row: Element) {
        observed.add(row);
      }
      disconnect() {
        observed.clear();
      }
    },
  );
  await act(async () => root.render(<ChatThread chat={longChat} />));
  const first = host.querySelector<HTMLElement>('[data-chat-question]')!;
  const ticks = host.querySelectorAll<HTMLButtonElement>('nav button');
  expect(ticks).toHaveLength(80);
  expect(observed.has(first)).toBe(true);
  expect(first.textContent).toBe('');
  expect(host.textContent).toContain('提问79');
  const show = (isIntersecting: boolean) =>
    notify([{ target: first, isIntersecting, boundingClientRect: first.getBoundingClientRect() }]);
  first.scrollIntoView = () => show(true);
  await act(async () => ticks[0]!.click());
  expect(first.textContent).toContain('提问0');
  await act(async () => show(false));
  expect(first.textContent).toBe('');
  await act(async () => ticks[0]!.click());
  expect(first.textContent).toContain('提问0');
});

it('跨屏选中后立即复制会包含中途未显示的消息，取消选择后恢复占位', async () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  await act(async () => root.render(<ChatThread chat={longChat} />));
  const questions = host.querySelectorAll<HTMLElement>('[data-chat-question]');
  const selection = window.getSelection()!;
  const range = document.createRange();
  range.setStartBefore(questions[0]!);
  range.setEndAfter(questions[79]!);
  selection.removeAllRanges();
  selection.addRange(range);
  await act(async () => {
    questions[0]!.dispatchEvent(new Event('copy', { bubbles: true }));
    expect(selection.toString()).toContain('提问42');
  });
  await act(async () => {
    selection.removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));
  });
  expect(questions[42]!.textContent).toBe('');
});

function showReply(
  parts: WorkspaceChat['messages'][number]['parts'],
  running = true,
  activeTool?: string,
) {
  return act(async () =>
    root.render(
      <ChatThread
        chat={{
          ...chat,
          running,
          activeTool,
          messages: [chat.messages[0]!, { role: 'assistant', content: '', startedAt: 1, parts }],
        }}
      />,
    ),
  );
}

it('没有工具时思考提示不可展开，有工具时复用最后一组标题，回放只显示工具', async () => {
  const status = () => host.querySelector('[role="status"]');
  const reasoning = { type: 'reasoning' as const, text: '隐含推理' };
  const text = { type: 'text' as const, text: '进度' };
  const file = { id: 'r', name: 'read', input: { path: 'src/a.ts' }, startedAt: 1 };
  const done = { type: 'tools' as const, results: [{ ...file, finishedAt: 2 }] };
  await showReply([]);
  expect(status()).not.toBeNull();
  const label = status()!.textContent;
  await showReply([text, reasoning]);
  expect(status()).not.toBeNull();
  expect(status()!.closest('button')).toBeNull();
  expect(host.textContent).not.toContain(reasoning.text);
  await showReply([text, reasoning, { type: 'tools', results: [file] }]);
  expect(status()).toBeNull();
  await showReply([done], true, 'run_code');
  expect(status()).toBeNull();
  await showReply([done]);
  expect(status()).toBeNull();
  const row = host.querySelector<HTMLButtonElement>('[data-slot="tool-group"] button')!;
  expect(row.textContent).toBe(label);
  await showReply([done, reasoning]);
  await act(async () => row.click());
  const actions = host.querySelectorAll('[data-slot="tool-step"]');
  expect(actions).toHaveLength(1);
  expect(actions[0]!.textContent).toContain('a.ts');
  expect(host.textContent).not.toContain(reasoning.text);
  await showReply([done, reasoning, text]);
  expect(host.querySelector('[data-assistant-body]')?.textContent).toBe(text.text);
  await showReply([done, reasoning], false);
  expect(host.querySelector('[data-slot="tool-group"]')?.textContent).toContain('a.ts');
  expect(host.textContent).not.toContain(label);
});

it('多个动作共用一个折叠行，用户展开后直到正文出现都保留原位', async () => {
  const file = { id: 'r', name: 'read', input: { path: 'src/a.ts' }, startedAt: 1 };
  const edit = { id: 'e', name: 'edit', input: { path: 'src/b.ts' }, startedAt: 3 };
  await showReply([{ type: 'tools', results: [file] }]);
  const row = () => host.querySelector<HTMLButtonElement>('[data-slot="tool-group"] button')!;
  const first = row();
  expect(first.textContent).toContain('a.ts');
  const prior = [
    { type: 'tools' as const, results: [{ ...file, finishedAt: 2 }] },
    { type: 'reasoning' as const, text: '思考片段' },
  ];
  await showReply(prior);
  expect(row()).toBe(first);
  expect(first.getAttribute('aria-expanded')).toBe('false');
  await act(async () => first.click());
  await showReply([...prior, { type: 'tools', results: [edit] }]);
  expect(row()).toBe(first);
  expect(first.textContent).toContain('b.ts');
  expect(first.getAttribute('aria-expanded')).toBe('true');
  expect(host.querySelectorAll('[data-slot="tool-group"]')).toHaveLength(1);
  const finished = {
    ...edit,
    finishedAt: 4,
    output: { text: '', details: { stat: { added: 12, deleted: 1 } } },
  };
  await showReply(
    [...prior, { type: 'tools', results: [finished] }, { type: 'text', text: '完成' }],
    false,
  );
  expect(row()).toBe(first);
  expect(first.getAttribute('aria-expanded')).toBe('true');
  expect(first.textContent).toContain('+12-1');
  expect(host.querySelectorAll('[data-slot="tool-step"]')).toHaveLength(2);
  expect(host.querySelector('[data-assistant-body]')?.textContent).toBe('完成');
});

it('网页搜索默认折叠，展开后只列出全部来源链接，保留同站不同页面', async () => {
  const query = 'Dela';
  const results = ['example.com/a', 'example.com/b', 'example.org/c', 'example.net/d'].map(
    (title) => ({ title, url: `https://${title}`, snippet: `摘要 ${title}` }),
  );
  const search = {
    id: 'search',
    name: 'web_search',
    input: { query },
    finishedAt: 2,
    output: { text: JSON.stringify({ query, results }) },
  };
  await showReply([{ type: 'tools', results: [search] }], false);
  const step = host.querySelector('[data-slot="tool-group"]')!;
  const toggle = step.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(step.querySelectorAll('a')).toHaveLength(0);
  await act(async () => toggle.click());
  const sources = step.querySelector('ul')!;
  const links = Array.from(sources.querySelectorAll('a'));
  expect(links.map((link) => link.href)).toEqual(results.map((item) => item.url));
  expect(sources.textContent).toBe(links.map((link) => link.textContent).join(''));
  await act(async () => toggle.click());
  expect(step.querySelectorAll('a')).toHaveLength(0);

  const failed = {
    id: 'command',
    name: 'bash',
    input: { command: 'date' },
    finishedAt: 1,
    output: { text: 'Command exited with code 1', isError: true },
  };
  const fetch = {
    id: 'fetch',
    name: 'web_fetch',
    input: { url: results[0]!.url, offset: 42 },
    finishedAt: 3,
    output: { text: '网页正文' },
  };
  const pending = { id: search.id, name: search.name, input: search.input, startedAt: 1 };
  await showReply([{ type: 'tools', results: [failed, pending] }], true, 'web_search');
  await act(async () => toggle.click());
  const statuses = () =>
    Array.from(step.querySelectorAll('[data-slot="tool-step"]'), (row) =>
      row.getAttribute('data-status'),
    );
  expect(statuses()).toEqual(['error', 'running']);
  const done = { type: 'tools' as const, results: [failed, search, fetch] };
  await showReply([done]);
  expect(statuses()).toEqual(['error', 'done', 'done']);
  const actions = step.querySelectorAll<HTMLButtonElement>(
    '[data-slot="tool-step"][data-status="done"] button',
  );
  expect(actions).toHaveLength(1);
  expect(actions[0]!.getAttribute('aria-expanded')).toBe('false');
  await act(async () => actions[0]!.click());
  await showReply([done], false);
  expect(Array.from(step.querySelectorAll('a'), (link) => link.href)).toEqual(
    results.map((item) => item.url),
  );
});

it('整轮失败显示错误卡与重试，重试以原文重发', async () => {
  const onEditLast = vi.fn();
  await act(async () =>
    root.render(
      <ChatThread
        onEditLast={onEditLast}
        chat={{
          ...chat,
          running: false,
          messages: [
            chat.messages[0]!,
            {
              role: 'assistant',
              content: '本次执行中断：模型请求失败（HTTP 401）',
              interrupted: true,
              startedAt: 1,
              finishedAt: 2,
              parts: [{ type: 'text', text: '本次执行中断：模型请求失败（HTTP 401）' }],
            },
          ],
        }}
      />,
    ),
  );
  const alert = host.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain('HTTP 401');
  await act(async () => alert.querySelector('button')!.click());
  expect(onEditLast).toHaveBeenCalledWith('检查滚动', undefined);
});

it('插队把一轮切成多段回复时，本轮改动卡片只挂在最后一段', async () => {
  const turnId = 'turn-1';
  await act(async () =>
    root.render(
      <ChatThread
        chat={{
          ...chat,
          running: false,
          messages: [
            { role: 'user', content: '先做 A', turnId },
            {
              role: 'assistant',
              content: '在做 A',
              startedAt: 1,
              finishedAt: 2,
              turnId,
              parts: [{ type: 'text', text: '在做 A' }],
            },
            { role: 'user', content: '顺便做 B', turnId },
            {
              role: 'assistant',
              content: 'A 和 B 都做完了',
              startedAt: 3,
              finishedAt: 4,
              turnId,
              parts: [{ type: 'text', text: 'A 和 B 都做完了' }],
            },
          ],
        }}
      />,
    ),
  );
  const cards = [...host.querySelectorAll('[data-turn-card]')];
  expect(cards).toHaveLength(1);
  expect(cards[0]!.parentElement!.textContent).toContain('A 和 B 都做完了');
});

it('上传附件显示在正文外，只有附件时也能点击打开原文件', async () => {
  const path = '/course/课程安排.pdf';
  const onOpenSource = vi.fn();
  for (const text of ['总结这份安排', '']) {
    await act(async () =>
      root.render(
        <ChatThread
          chat={{
            ...chat,
            running: false,
            messages: [
              { role: 'user', content: text, attachments: [{ name: '课程安排.pdf', path }] },
            ],
          }}
          onOpenSource={onOpenSource}
        />,
      ),
    );
    const bubble = host.querySelector('[data-slot="user-message-bubble"]');
    expect(bubble?.textContent ?? '').toBe(text);
    const attachment = host.querySelector<HTMLButtonElement>(
      'button[title="课程安排.pdf"], button[title="/course/课程安排.pdf"]',
    )!;
    expect(bubble?.contains(attachment) ?? false).toBe(false);
    await act(async () => attachment.click());
    expect(onOpenSource).toHaveBeenCalledWith(path);
  }
});

it('包含多个中断文本片段时全部剥离正文，只在错误卡显示最后一条原因', async () => {
  await act(async () =>
    root.render(
      <ChatThread
        onEditLast={vi.fn()}
        chat={{
          ...chat,
          running: false,
          messages: [
            chat.messages[0]!,
            {
              role: 'assistant',
              content: '正在排查\n本次执行中断：429 first\n本次执行中断：429 latest rate limit',
              interrupted: true,
              startedAt: 1,
              finishedAt: 2,
              parts: [
                { type: 'text', text: '正在排查' },
                { type: 'text', text: '本次执行中断：429 first' },
                { type: 'text', text: '本次执行中断：429 latest rate limit' },
              ],
            },
          ],
        }}
      />,
    ),
  );
  expect(host.textContent).toContain('正在排查');
  expect(host.textContent).not.toContain('本次执行中断：');
  expect(host.textContent).not.toContain('429 first');
  const alert = host.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain('429 latest rate limit');
});
