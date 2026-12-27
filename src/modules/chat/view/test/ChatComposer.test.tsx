// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ContextUsageView } from '../../../../core/protocol/agent';

// 契约客户端在模块加载时取 bridge，须先于导入装好。
vi.hoisted(() => {
  window.dela = {
    bridge: {
      invoke: async (channel: string) =>
        channel === 'capabilities:listWebSearchOptions' ? { entries: [], selectedId: null } : [],
      subscribe: () => () => {},
    },
  } as unknown as NonNullable<typeof window.dela>;
});
import { ChatComposer, cacheHitRateText } from '../ChatComposer';
import { ChatDropArea } from '../ChatDropArea';
import { explorerFileDragType } from '../../../workspace/view';
import { useChatDrafts } from '../drafts';
import type { ComposerEditor } from '../ComposerEditor';

// 编辑器（CodeMirror）不参与本次验证：换成只回传文本变化的 textarea。
vi.mock('../ComposerEditor', () => ({
  ComposerEditor: ({
    value,
    onChange,
    onCaret,
    handleRef,
  }: ComponentProps<typeof ComposerEditor>) => {
    handleRef.current = {
      focus: () => {},
      insertAt: (at, text) => {
        const next = `${value.slice(0, at)}${text}${value.slice(at)}`;
        onChange(next);
        onCaret(next, at + text.length);
      },
      replaceRange: (start, end, text) => {
        const next = `${value.slice(0, start)}${text}${value.slice(end)}`;
        onChange(next);
        onCaret(next, start + text.length);
      },
      selectionStart: () => value.length,
    };
    return (
      <textarea
        aria-label="发送给助手"
        onChange={(event) => {
          const next = event.target.value;
          onChange(next);
          onCaret(next, next.length);
        }}
        value={value}
      />
    );
  },
}));

let host: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

function Harness({
  contextUsage,
  busy = false,
  sidechat = false,
  searchReferences,
  referenceOptions = [],
  onSend = () => {},
}: {
  busy?: boolean;
  sidechat?: boolean;
  contextUsage: ContextUsageView;
  searchReferences?: ComponentProps<typeof ChatComposer>['searchReferences'];
  referenceOptions?: ComponentProps<typeof ChatComposer>['referenceOptions'];
  onSend?: ComponentProps<typeof ChatComposer>['onSend'];
}) {
  const value = useChatDrafts((state) => state.drafts.test?.prompt ?? '');
  return (
    <QueryClientProvider client={queryClient}>
      <ChatComposer
        attachments={[]}
        comments={[]}
        onCommentsChange={() => {}}
        busy={busy}
        sidechat={sidechat}
        configured
        context={null}
        contextUsage={contextUsage}
        effort={null}
        effortLevels={[]}
        model="test-model"
        draftKey="test"
        images={[]}
        onAddAttachmentView={() => {}}
        onChange={(prompt, references) =>
          useChatDrafts.getState().update('test', { prompt, ...(references ? { references } : {}) })
        }
        onEffortSelect={() => {}}
        onModelSelect={() => {}}
        onRemoveAttachment={() => {}}
        onSend={onSend}
        onStop={() => {}}
        referenceOptions={referenceOptions}
        searchReferences={searchReferences}
        value={value}
      />
    </QueryClientProvider>
  );
}

const usage = (patch: Partial<ContextUsageView> = {}): ContextUsageView => ({
  tokens: 12000,
  contextWindow: 200000,
  percent: 6,
  ...patch,
});

/** 受控输入必须绕过 React 改写的 value setter，否则事件会被当成未变化。 */
function typeText(text: string) {
  const editor = host.querySelector<HTMLTextAreaElement>('textarea')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(editor, text);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  useChatDrafts.setState({ drafts: {} });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // 查询通知默认走 setTimeout，act 等不到；改为微任务让一次 await 就能收敛。
  notifyManager.setScheduler(queueMicrotask);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete window.dela;
});

async function settleSearch() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 180));
  });
  await act(async () => {});
}

it('在对话正文放下多个文件会保留草稿，只在点击发送时提交引用', async () => {
  const files = [
    { key: '/course/实验 1.md', title: '实验 1.md' },
    { key: '/course/实验 2.md', title: '实验 2.md' },
  ];
  const sent = vi.fn();
  await act(async () =>
    root.render(
      <ChatDropArea projectId={null}>
        <article>对话正文</article>
        <Harness contextUsage={usage()} referenceOptions={files} onSend={sent} />
      </ChatDropArea>,
    ),
  );
  typeText('对比');
  const body = host.querySelector('article')!;
  const drop = Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
    dataTransfer: {
      types: [explorerFileDragType],
      getData: () => files.map(({ key }) => key).join('\n'),
    },
  });
  act(() => {
    body.dispatchEvent(drop);
  });
  expect(drop.defaultPrevented).toBe(true);
  expect(host.querySelector('textarea')!.value.trim()).toEqual('对比 “@实验 1.md” “@实验 2.md”');
  expect(sent).not.toHaveBeenCalled();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="发送"]')!.click(),
  );
  expect(sent).toHaveBeenCalledExactlyOnceWith(files);
});

it('命令候选显示终端图标和一个斜杠，点选后保留命令前缀和参数空格', async () => {
  await act(async () => root.render(<Harness contextUsage={usage()} />));
  typeText('/comp');
  const option = host.querySelector<HTMLElement>('[role="option"]')!;
  expect(option.querySelector('svg.lucide-square-terminal')).not.toBeNull();
  expect(option.textContent).toMatch(/^\/compact/);
  await act(async () => option.click());
  expect(host.querySelector('textarea')?.value).toBe('/compact ');
  expect(host.querySelector('[role="listbox"]')).toBeNull();
});

it('已选引用随正文发送，切换搜索和删除后恢复正文不会丢失路径', async () => {
  const first = { key: '/project/deep/first.md', title: 'deep/first.md' };
  const second = { key: '/project/second.md', title: 'second.md' };
  const search = vi.fn(async (query: string) => (query.includes('second') ? [second] : [first]));
  const sent = vi.fn();
  await act(async () =>
    root.render(<Harness contextUsage={usage()} searchReferences={search} onSend={sent} />),
  );
  typeText('@deep');
  await settleSearch();
  await act(async () => host.querySelector<HTMLElement>('[role="option"]')!.click());

  typeText('@deep/first.md @second');
  await settleSearch();
  await act(async () => host.querySelector<HTMLElement>('[role="option"]')!.click());
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="发送"]')!.click(),
  );
  expect(sent).toHaveBeenLastCalledWith([first, second]);

  typeText('只发送文字');
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="发送"]')!.click(),
  );
  expect(sent).toHaveBeenLastCalledWith([]);
  typeText('@deep/first.md 请检查');
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="发送"]')!.click(),
  );
  expect(sent).toHaveBeenLastCalledWith([first]);
});

it('较早的搜索晚返回时不会替换当前查询的候选', async () => {
  let finish: ((value: { key: string; title: string }[]) => void) | undefined;
  const search = vi.fn((query: string) =>
    query === 'old'
      ? new Promise<{ key: string; title: string }[]>((resolve) => {
          finish = resolve;
        })
      : Promise.resolve([{ key: '/project/new.md', title: 'new.md' }]),
  );
  await act(async () => root.render(<Harness contextUsage={usage()} searchReferences={search} />));
  typeText('@old');
  await settleSearch();
  typeText('@new');
  await settleSearch();
  await act(async () => finish!([{ key: '/project/old.md', title: 'old.md' }]));
  expect(host.querySelector('[role="option"]')?.textContent).toBe('new.md');
});

it('重新打开同一个查询可发现新增文件，搜索失败时清除旧候选', async () => {
  const search = vi.fn(async () => [{ key: '/project/note.md', title: 'note.md' }]);
  await act(async () => root.render(<Harness contextUsage={usage()} searchReferences={search} />));
  typeText('@note');
  await settleSearch();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(1);
  typeText('');
  await settleSearch();
  search.mockResolvedValue([
    { key: '/project/note.md', title: 'note.md' },
    { key: '/project/new-note.md', title: 'new-note.md' },
  ]);
  typeText('@note');
  await settleSearch();
  expect([...host.querySelectorAll('[role="option"]')].map((item) => item.textContent)).toEqual([
    'note.md',
    'new-note.md',
  ]);
  typeText('');
  await settleSearch();
  search.mockRejectedValue(new Error('连接中断'));
  typeText('@note');
  await settleSearch();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(0);
  expect(host.querySelector('[role="status"]')).not.toBeNull();
});

it('命中率文本只在拿到两个累计字段且分母大于 0 时才算数，其余留空', () => {
  // main 未给出字段 = 提供商不上报缓存：不能显示成 0%。
  expect(cacheHitRateText(usage())).toBe('—');
  expect(cacheHitRateText(usage({ inputTokens: 100 }))).toBe('—');
  expect(cacheHitRateText(usage({ cachedTokens: 100 }))).toBe('—');
  expect(cacheHitRateText(usage({ inputTokens: 0, cachedTokens: 0 }))).toBe('—');
  // 上报过缓存写、但当次没命中：这是真实的 0%，要和「没有数据」区分开。
  expect(cacheHitRateText(usage({ inputTokens: 1000, cachedTokens: 0 }))).toBe('0.0%');
  expect(cacheHitRateText(usage({ inputTokens: 1, cachedTokens: 2 }))).toBe('66.7%');
});

it('运行中输入框有内容时按钮是发送（插队），清空后变回停止；旁问运行中始终是停止', async () => {
  const button = () =>
    host.querySelector<HTMLButtonElement>(
      'button[aria-label="发送"], button[aria-label="停止执行"]',
    )!;
  await act(async () => root.render(<Harness busy contextUsage={usage()} />));
  expect(button().getAttribute('aria-label')).toBe('停止执行');
  typeText('顺便看一下 B');
  expect(button().getAttribute('aria-label')).toBe('发送');
  typeText('');
  expect(button().getAttribute('aria-label')).toBe('停止执行');

  await act(async () => root.render(<Harness busy contextUsage={usage()} sidechat />));
  typeText('顺便问一句');
  expect(button().getAttribute('aria-label')).toBe('停止执行');
});
