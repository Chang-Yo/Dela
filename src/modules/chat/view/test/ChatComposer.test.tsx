// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SESSION_LIST_LIMIT, type ContextUsageView } from '../../../../core/protocol/agent';

// 契约客户端在模块加载时取 bridge，须先于导入装好。
const dela = vi.hoisted(() => {
  window.dela = {
    bridge: {
      invoke: async (channel: string) =>
        channel === 'capabilities:listWebSearchOptions' ? { entries: [], selectedId: null } : [],
      subscribe: () => () => {},
    },
  } as unknown as NonNullable<typeof window.dela>;
  return window.dela;
});
import { ChatComposer, cacheHitRateText } from '../ChatComposer';
import { ChatDropArea } from '../ChatDropArea';
import { browserTabId } from '../../../browser/contract';
import { useBrowserStore } from '../../../browser/view';
import { chatClient, capabilitiesClient, llmClient } from '../client';
import { referencePayload, referenceText } from '../reference-tokens';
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
    menu,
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
        onKeyDown={(event) => {
          const key = {
            ArrowDown: 'down',
            ArrowRight: 'next',
            Enter: 'select',
            Escape: 'close',
          } as const;
          const action = key[event.key as keyof typeof key];
          if (action && menu.onKey(action)) event.preventDefault();
        }}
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
  const draft = useChatDrafts((state) => state.drafts.test);
  return (
    <QueryClientProvider client={queryClient}>
      <ChatComposer
        attachments={[]}
        comments={draft?.comments ?? []}
        onCommentsChange={(comments) => useChatDrafts.getState().update('test', { comments })}
        busy={busy}
        sidechat={sidechat}
        configured
        context={null}
        contextUsage={contextUsage}
        effort={null}
        effortLevels={[]}
        model="test-model"
        sessionId="test"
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
        value={draft?.prompt ?? ''}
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
  window.dela = dela;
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
  useBrowserStore.setState({ live: {}, pages: {} });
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

async function press(key: string) {
  await act(async () => {
    host
      .querySelector('textarea')!
      .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}

it('来源轮流出现，筛选后能用键盘选择第九个文件，# 仍能直接引用会话', async () => {
  const files = Array.from({ length: 60 }, (_, i) => ({
    key: `/project/${i}.md`,
    title: `${i}.md`,
  }));
  const session = { key: 'other', title: '上次讨论', kind: 'session' as const };
  const sent = vi.fn();
  await act(async () =>
    root.render(
      <Harness contextUsage={usage()} referenceOptions={[...files, session]} onSend={sent} />,
    ),
  );
  typeText('参考');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="引用资料"]')!.click());
  expect(host.querySelectorAll('[role="option"]')[1]?.textContent).toBe(session.title);
  // 拖滚动条时按下事件落在列表上，不能让编辑器失焦关闭候选。
  const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  host.querySelector('[role="listbox"]')!.dispatchEvent(mouseDown);
  expect(mouseDown.defaultPrevented).toBe(true);
  await press('ArrowRight');
  for (let i = 0; i < 8; i++) await press('ArrowDown');
  await press('Enter');
  expect(useChatDrafts.getState().drafts.test?.prompt).toBe('参考 “@8.md” ');
  typeText('参考 “@8.md” #上次');
  await press('Enter');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="发送"]')!.click());
  expect(sent).toHaveBeenCalledExactlyOnceWith([files[8], session]);
});

it('选择同名的技能和 MCP 后按正文分别发送，禁用的服务不出现在候选中', async () => {
  const skills = vi
    .spyOn(chatClient, 'sessionSkills')
    .mockResolvedValue([{ name: 'review', description: '检查文稿' }]);
  vi.spyOn(capabilitiesClient, 'listMcpServers').mockResolvedValue(
    ['review', 'off'].map((name) => ({
      id: name,
      name,
      transport: 'stdio',
      enabled: name === 'review',
      status: 'disconnected',
      hasLogin: false,
      hasHeaders: false,
      toolCount: null,
      error: null,
    })),
  );
  const sent = vi.fn();
  await act(async () => root.render(<Harness contextUsage={usage()} onSend={sent} />));
  expect(skills).not.toHaveBeenCalled();
  typeText('@文稿');
  await act(async () => {});
  expect(skills).toHaveBeenCalledWith('test');
  await press('Enter');
  const skill = useChatDrafts.getState().drafts.test!.prompt;
  typeText(skill + '@');
  await act(async () =>
    [...host.querySelectorAll('button')].find((element) => element.textContent === 'MCP')!.click(),
  );
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(1);
  await press('Enter');
  const send = () => host.querySelector<HTMLButtonElement>('[aria-label="发送"]')!.click();
  await act(async () => send());
  expect(referencePayload(sent.mock.calls[0]![0])).toEqual({
    context: [],
    contextTitles: [],
    capabilities: [
      { kind: 'skill', name: 'review' },
      { kind: 'mcp', name: 'review' },
    ],
  });
  typeText(skill);
  await act(async () => send());
  expect(sent.mock.calls[1]![0].map(referenceText)).toEqual([skill.trim()]);
});

it('会话超过侧栏上限时能引用更早的记录，附件沿用文件选择器', async () => {
  const recent = Array.from({ length: SESSION_LIST_LIMIT }, (_, i) => ({
    key: String(i),
    title: `会话 ${i}`,
    kind: 'session' as const,
  }));
  const date = '2025-01-11T12:00:00';
  const earlier = { id: 'old', title: '上学期的课表', createdAt: date, updatedAt: date };
  vi.spyOn(chatClient, 'referenceSessions').mockResolvedValue([earlier]);
  const pick = vi.spyOn(chatClient, 'pickMedia').mockResolvedValue([]);
  const sent = vi.fn();
  await act(async () =>
    root.render(<Harness contextUsage={usage()} referenceOptions={recent} onSend={sent} />),
  );
  typeText('@课表');
  await act(async () => {});
  await press('Enter');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="引用资料"]')!.click());
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="附件"]')!.click());
  expect(pick).toHaveBeenCalledOnce();
  expect(useChatDrafts.getState().drafts.test?.prompt).toBe('“#上学期的课表” ');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="发送"]')!.click());
  expect(sent).toHaveBeenCalledWith([{ key: 'old', title: earlier.title, kind: 'session' }]);
});

it('网页只列出已打开的标签，引用保留标签标识和清理过的网址，不带网址参数', async () => {
  const browser = useBrowserStore.getState();
  const tab = crypto.randomUUID();
  const id = browserTabId(null, tab);
  browser.navigate(id, 'https://example.org/course?private=1#part');
  browser.updatePage(id, { title: '试卷' });
  browser.setVisible(id, true);
  browser.updateLive(id, { contentsId: 1 });
  browser.setVisible(id, false);
  browser.navigate(browserTabId(null, crypto.randomUUID()), 'https://example.org/dormant');
  await act(async () => root.render(<Harness contextUsage={usage()} />));
  typeText('总结＠example');
  await act(async () => {});
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(1);
  await press('Enter');
  expect(useChatDrafts.getState().drafts.test).toMatchObject({
    prompt: '总结',
    comments: [
      { quote: '试卷', source: { type: 'web-page', tab, url: 'https://example.org/course' } },
    ],
  });
});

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
  const search = vi.fn(async (query: string) => ({
    files: query.includes('second') ? [second] : [first],
    truncated: false,
  }));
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
  const search = vi.fn(async (query: string) => ({
    files:
      query === 'old'
        ? await new Promise<{ key: string; title: string }[]>((resolve) => {
            finish = resolve;
          })
        : [{ key: '/project/new.md', title: 'new.md' }],
    truncated: false,
  }));
  await act(async () => root.render(<Harness contextUsage={usage()} searchReferences={search} />));
  typeText('@old');
  await settleSearch();
  typeText('@new');
  await settleSearch();
  await act(async () => finish!([{ key: '/project/old.md', title: 'old.md' }]));
  expect(host.querySelector('[role="option"]')?.textContent).toBe('new.md');
});

it('重新打开同一个查询可发现新增文件，搜索失败时清除旧候选', async () => {
  const search = vi.fn(async () => ({
    files: [{ key: '/project/note.md', title: 'note.md' }],
    truncated: false,
  }));
  await act(async () => root.render(<Harness contextUsage={usage()} searchReferences={search} />));
  typeText('@note');
  await settleSearch();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(1);
  typeText('');
  await settleSearch();
  search.mockResolvedValue({
    files: [
      { key: '/project/note.md', title: 'note.md' },
      { key: '/project/new-note.md', title: 'new-note.md' },
    ],
    truncated: false,
  });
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

it('旁问里的模型列表加载失败后能原地重试，保留正在输入的问题', async () => {
  const list = vi
    .spyOn(llmClient, 'list')
    .mockRejectedValueOnce(new Error('ETIMEDOUT'))
    .mockResolvedValue([]);
  await act(async () => root.render(<Harness sidechat contextUsage={usage()} />));
  typeText('继续追问');
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="模型服务"]')!.click(),
  );
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('请求超时');
  await act(async () => dialog.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(list).toHaveBeenCalledTimes(2);
  expect(dialog.textContent).toContain('打开设置');
  expect(host.querySelector('textarea')!.value).toBe('继续追问');
});

it('运行中输入框有内容时同时显示停止与插队发送，清空后仅保留停止；旁问与主对话一致', async () => {
  const sendButton = () => host.querySelector<HTMLButtonElement>('button[aria-label="发送"]');
  const stopButton = () => host.querySelector<HTMLButtonElement>('button[aria-label="停止执行"]');
  await act(async () => root.render(<Harness busy contextUsage={usage()} />));
  expect(stopButton()).not.toBeNull();
  expect(sendButton()).toBeNull();
  typeText('顺便看一下 B');
  expect(sendButton()).not.toBeNull();
  expect(stopButton()).not.toBeNull();
  typeText('');
  expect(stopButton()).not.toBeNull();
  expect(sendButton()).toBeNull();

  await act(async () => root.render(<Harness busy contextUsage={usage()} sidechat />));
  typeText('顺便问一句');
  expect(stopButton()).not.toBeNull();
  expect(sendButton()).not.toBeNull();
});

it('旁问输入 / 列出基本会话命令，但不包含嵌套的 /btw', async () => {
  await act(async () => root.render(<Harness sidechat contextUsage={usage()} />));
  typeText('/');
  const labels = [...host.querySelectorAll('[role="option"]')].map((el) => el.textContent ?? '');
  expect(labels.some((text) => text.startsWith('/compact'))).toBe(true);
  expect(labels.some((text) => text.startsWith('/reload'))).toBe(true);
  expect(labels.some((text) => text.startsWith('/name'))).toBe(true);
  expect(labels.some((text) => text.startsWith('/new'))).toBe(true);
  expect(labels.some((text) => text.startsWith('/btw'))).toBe(false);
});
