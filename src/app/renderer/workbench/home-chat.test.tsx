// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { WorkspaceChat } from '../../../core/protocol/agent';

// 契约客户端在模块加载时取 bridge，须先于导入装好；各用例按通道替换或监视 handler。
const { api, dela, listeners, matchMedia } = vi.hoisted(() => {
  const api: Record<string, (input: never) => unknown> = {};
  const listeners: Record<string, (payload: unknown) => void> = {};
  const dela = {
    bridge: {
      invoke: async (channel: string, input: never) => api[channel]!(input),
      subscribe: (channel: string, listener: (payload: unknown) => void) => {
        listeners[channel] = listener;
        return () => {
          delete listeners[channel];
        };
      },
    },
  } as unknown as NonNullable<typeof window.dela>;
  window.dela = dela;
  // 目录在导入时查询宽度，折叠面板在挂载时订阅减少动态效果的偏好。
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('matchMedia', matchMedia);
  return { api, dela, listeners, matchMedia };
});
import { useNavigationStore } from '../navigation/view';
import { useWorkbenchLayout } from './layout-store';
import { walkGroups } from './layout-schema';
import { TabBar } from './TabBar';
import { BrowserCommentTargets } from './BrowserLayer';
import { workbenchChatSource } from './WorkbenchShell';
import { useBrowserStore } from '../../../modules/browser/view';
import { toasts } from '../../../ui/toast';
import {
  ChatHome,
  ChatTab,
  ChatTabSourceProvider,
  useChatDrafts,
  useSessions,
  type ReferenceEntry,
} from '../../../modules/chat/view';

// 保留 ChatHome、ChatTab、发送逻辑与导航 store；输入编辑器和消息排版不参与路由验证。
vi.mock('../../../modules/chat/view/ChatComposer', () => ({
  ChatComposer: ({
    value,
    onChange,
    onSend,
    notice,
  }: {
    value: string;
    onChange: (value: string) => void;
    onSend: (references: ReferenceEntry[]) => void;
    notice?: string | null;
  }) => (
    <>
      <input
        aria-label="消息输入"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <button onClick={() => onSend([])}>发送</button>
      {notice && <p role="alert">{notice}</p>}
    </>
  ),
}));
vi.mock('../../../modules/chat/view/ChatThread', () => ({
  ChatThread: ({ chat, footer }: { chat: WorkspaceChat; footer?: ReactNode }) => (
    <>
      <div aria-label="对话消息">{chat.messages.map((message) => message.content).join('\n')}</div>
      {footer}
    </>
  ),
}));

// 查询结果默认经 setTimeout 通知，act 等不到：改走微任务。
notifyManager.setScheduler(queueMicrotask);

let host: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

const noChatTab = () =>
  !walkGroups(useWorkbenchLayout.getState().root).some((group) =>
    group.tabs.some((tab) => tab.startsWith('chat:')),
  );

/** 代替工作台装配层：把导航的首页请求交给首页，跳转接到真实导航 store。 */
function Home() {
  const request = useNavigationStore((state) => state.generalChat);
  const source = {
    navigate: useNavigationStore.getState().navigate,
    workbench: { open: () => {}, openDocument: () => {}, close: () => {} },
    replyActions: [],
  };
  return (
    <QueryClientProvider client={queryClient}>
      <ChatTabSourceProvider source={source}>
        <ChatHome request={request} />
      </ChatTabSourceProvider>
    </QueryClientProvider>
  );
}

function emptyChat(sessionId: string): WorkspaceChat {
  return {
    sessionId,
    projectId: null,
    cwd: null,
    configured: true,
    providerId: null,
    providerName: null,
    model: 'test',
    modelUnavailable: false,
    effortLevels: [],
    effort: null,
    messages: [],
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', matchMedia);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  useNavigationStore.setState({
    view: 'home',
    projectId: null,
    generalChat: null,
    backStack: [],
    forwardStack: [],
  });
  useWorkbenchLayout.setState({ pendingReveal: null });
  useSessions.setState({ chats: {}, lists: {}, homeSessionId: null });
  useChatDrafts.setState({ drafts: {} });
  for (const channel of Object.keys(api)) delete api[channel];
  Object.assign(api, {
    'agent:create-session': async () => emptyChat('first'),
    'agent:list-sessions': async () => [],
    'agent:open-session': async ({ sessionId }: { sessionId: string }) =>
      useSessions.getState().chats[sessionId]!,
    'agent:ask': async ({ sessionId, text }: { sessionId: string; text: string }) => ({
      ...emptyChat(sessionId),
      messages: [
        { role: 'user' as const, content: text },
        { role: 'assistant' as const, content: '回答' },
      ],
    }),
  });
  window.dela = dela;
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  delete window.dela;
  vi.unstubAllGlobals();
});

it('随聊发送首条消息后保持首页聊天，继续显示同一会话的回复', async () => {
  await act(async () => root.render(<Home />));
  await act(async () => useChatDrafts.getState().update('first', { prompt: '测试随聊' }));
  await act(async () =>
    host.querySelectorAll('button').forEach((button) => {
      if (button.textContent === '发送') button.click();
    }),
  );
  expect(host.querySelector('[aria-label="对话消息"]')?.textContent).toBe('测试随聊\n回答');
  expect(useNavigationStore.getState().view).toBe('home');
  expect(useWorkbenchLayout.getState().pendingReveal).toBeNull();
  expect(noChatTab()).toBe(true);
});

it('对话资料只操作当前主对话的后台任务，并能从首页重开指定旁问', async () => {
  const layout = useWorkbenchLayout.getState();
  onTestFinished(() => useWorkbenchLayout.setState(layout));
  const sidechat = { parentId: 'first', title: '栈和堆' };
  const stop = vi.fn();
  const list = vi.fn(async () => [{ id: 'side', title: sidechat.title }]);
  api['agent:create-session'] = async () => ({
    ...emptyChat('first'),
    tasks: [{ id: 'job', kind: 'bash', label: 'sleep 30', startedAt: Date.now() }],
  });
  api['agent:list-sidechats'] = list;
  api['agent:open-session'] = async () => ({ ...emptyChat('side'), sidechat });
  api['agent:stop-task'] = stop;
  await act(async () => root.render(<Home />));
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="对话资料"]')!.click(),
  );
  expect(list).toHaveBeenCalledWith({ parentId: 'first' });
  const panel = document.querySelector('[role="dialog"][aria-label="对话资料"]')!;
  await act(async () =>
    panel.querySelector<HTMLButtonElement>('button[aria-label^="停止后台任务"]')!.click(),
  );
  expect(stop).toHaveBeenCalledWith({ sessionId: 'first', taskId: 'job' });
  await act(async () =>
    panel.querySelector<HTMLButtonElement>('li button[title="栈和堆"]')!.click(),
  );
  expect(useNavigationStore.getState().view).toBe('workbench');
  expect(useWorkbenchLayout.getState().pendingReveal?.tabs).toEqual(['sidechat:first:side']);
});

it('旁问列表读取失败时说明原因，重试后显示当前对话的旁问', async () => {
  const list = vi
    .fn()
    .mockRejectedValueOnce(new Error('ETIMEDOUT'))
    .mockResolvedValue([{ id: 'side', title: '栈和堆' }]);
  api['agent:list-sidechats'] = list;
  await act(async () => root.render(<Home />));
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="对话资料"]')!.click(),
  );
  const section = document.querySelector('section[aria-label="旁问"]')!;
  expect(section.querySelector('[role="alert"]')?.textContent).toContain('请求超时');
  await act(async () => section.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(list).toHaveBeenCalledTimes(2);
  expect(list).toHaveBeenLastCalledWith({ parentId: 'first' });
  expect(section.querySelector('li button')?.textContent).toBe('栈和堆');
});

it('恢复旁问标签失败时可重新读取原记录，保留未发送的草稿', async () => {
  const open = vi
    .fn()
    .mockRejectedValueOnce(new Error('ECONNRESET'))
    .mockResolvedValue({
      ...emptyChat('side'),
      sidechat: { parentId: 'first', title: '时间片' },
      messages: [{ role: 'user', content: '为什么要轮转？' }],
    });
  api['agent:open-session'] = open;
  useChatDrafts.getState().update('side', { prompt: '继续追问' });
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <ChatTabSourceProvider source={workbenchChatSource}>
          <ChatTab tabId="sidechat:first:side" />
        </ChatTabSourceProvider>
      </QueryClientProvider>,
    ),
  );
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('网络连接中断');
  await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(open).toHaveBeenCalledTimes(2);
  expect(open).toHaveBeenLastCalledWith({ sessionId: 'side' });
  expect(host.querySelector('[aria-label="对话消息"]')?.textContent).toBe('为什么要轮转？');
  expect(host.querySelector<HTMLInputElement>('[aria-label="消息输入"]')?.value).toBe('继续追问');
});

it('从随聊的资料中打开附件和网页，保留原会话和已打开的预览，只汇总用户发过的资源', async () => {
  const layout = useWorkbenchLayout.getState();
  const pages = useBrowserStore.getState().pages;
  onTestFinished(() => {
    const timer = useWorkbenchLayout.getState().persistTimer;
    if (timer) clearTimeout(timer);
    useWorkbenchLayout.setState(layout);
    useBrowserStore.setState({ pages });
  });
  layout.openTab('document:other.md', undefined, { preview: true });
  const url = 'https://example.org/notes?week=2#review';
  const path = 'C:/course/notes.md';
  const source = {
    title: '课程网页',
    url,
    type: 'web-page',
    tab: crypto.randomUUID(),
    capturedAt: new Date().toISOString(),
  };
  api['agent:list-sidechats'] = async () => [];
  api['agent:create-session'] = async () => ({
    ...emptyChat('first'),
    messages: [
      {
        role: 'user',
        content:
          '对比这两份笔记和 http://localhost:5173/lab，参考 HTTPS://校园.中国/课程。\n```\nhttps://example.org/code\n```',
        attachments: [
          { name: 'notes.md', path },
          { name: 'notes.md', path: 'C:/other/notes.md' },
        ],
        comments: [{ quote: source.title, comment: '', source }],
      },
      { role: 'assistant', content: 'https://example.org/unrelated' },
      {
        role: 'user',
        content: `看一下 ${url}。还有 [课程表](https://example.org/schedule)`,
        sources: [{ key: path, title: 'notes.md' }],
        comments: [{ quote: '重点', comment: '', source: { ...source, type: 'web-element' } }],
      },
    ],
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <ChatTabSourceProvider source={workbenchChatSource}>
          <ChatHome request={null} />
        </ChatTabSourceProvider>
      </QueryClientProvider>,
    ),
  );
  const open = async (target: string) => {
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="对话资料"]')!.click(),
    );
    const list = document.querySelector('section[aria-label="资源"]')!;
    const rows = [...list.querySelectorAll<HTMLButtonElement>('li button')];
    expect(rows.map((row) => row.title).sort()).toEqual(
      [
        path,
        'C:/other/notes.md',
        url,
        'https://example.org/schedule',
        'http://localhost:5173/lab',
        new URL('https://校园.中国/课程').href,
      ].sort(),
    );
    expect(rows.find((row) => row.title === path)?.textContent).toContain('course');
    await act(async () => rows.find((row) => row.title === target)!.click());
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  };
  await open(path);
  expect(useNavigationStore.getState().view).toBe('workbench');
  const group = () => walkGroups(useWorkbenchLayout.getState().root)[0]!;
  expect(group().tabs).toEqual(['document:other.md', 'chat:first', `document:${path}`]);
  expect(group().preview).toBe('document:other.md');
  await open(url);
  expect(group().active).toMatch(/^browser:/);
  expect(useBrowserStore.getState().pages[group().active!]?.url).toBe(url);
});

it('主对话窄到隐藏资料入口时关闭浮层，重新变宽后要主动打开', async () => {
  const watchers = new Map<ResizeObserver, (width: number) => void>();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element) {
        if (!target.matches('button[aria-label="对话资料"]')) return;
        watchers.set(this, (width) => {
          const contentRect = new DOMRect(0, 0, width, width);
          this.callback([{ target, contentRect } as ResizeObserverEntry], this);
        });
      }
      unobserve() {
        watchers.delete(this);
      }
      disconnect() {
        watchers.delete(this);
      }
    },
  );
  api['agent:list-sidechats'] = async () => [];
  await act(async () => root.render(<Home />));
  const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="对话资料"]')!;
  const panel = () => document.querySelector('[role="dialog"][aria-label="对话资料"]');
  const resize = (width: number) =>
    act(async () => {
      for (const watch of watchers.values()) watch(width);
    });
  await act(async () => trigger.click());
  expect(panel()).toBeTruthy();
  await resize(0);
  expect(panel()).toBeNull();
  await resize(28);
  expect(panel()).toBeNull();
  await act(async () => trigger.click());
  expect(panel()).toBeTruthy();
});

it('对话资料列出前台、后台与历史子 Agent，续接后只显示一次，点击进入对应子会话', async () => {
  const subagents = [
    { id: 'now', title: '核对引用' },
    { id: 'bg', title: '检查文件' },
    { id: 'old', title: '整理论文' },
  ];
  const parent: WorkspaceChat = {
    ...emptyChat('first'),
    running: true,
    subagents,
    tasks: [{ id: 'bg', kind: 'subagent', label: '检查文件', startedAt: Date.now() }],
    messages: [
      {
        role: 'assistant',
        content: '',
        toolResults: [
          {
            id: 'one',
            name: 'task',
            input: {},
            finishedAt: 1,
            output: { text: '', details: { taskId: 'old', status: 'completed' } },
          },
          {
            id: 'two',
            name: 'task',
            input: {},
            finishedAt: 2,
            output: { text: '', details: { taskId: 'old', status: 'stopped' } },
          },
          {
            id: 'three',
            name: 'task',
            input: {},
            output: { text: '', details: { taskId: 'now', status: 'running' } },
          },
        ],
      },
    ],
  };
  api['agent:create-session'] = async () => parent;
  api['agent:list-sidechats'] = async () => [];
  api['agent:open-session'] = async () => ({
    ...emptyChat('old'),
    subagent: { parentId: 'first', description: '整理论文' },
  });
  const stop = vi.fn();
  api['agent:stop-task'] = stop;
  await act(async () => root.render(<Home />));
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="对话资料"]')!.click(),
  );
  const panel = document.querySelector('[role="dialog"][aria-label="对话资料"]')!;
  const group = panel.querySelector('section[aria-label="子 Agent"]')!;
  expect(group.querySelectorAll('li')).toHaveLength(3);
  expect(group.querySelector('button[title="核对引用"]')).toBeTruthy();
  const history = group.querySelector<HTMLButtonElement>('button[title="整理论文"]')!;
  expect(group.querySelectorAll('button[aria-label^="停止后台任务"]')).toHaveLength(1);
  await act(async () =>
    group.querySelector<HTMLButtonElement>('button[aria-label^="停止后台任务"]')!.click(),
  );
  expect(stop).toHaveBeenCalledWith({ sessionId: 'first', taskId: 'bg' });
  await act(async () => history.click());
  expect(useNavigationStore.getState().generalChat?.sessionId).toBe('old');
  expect(panel.isConnected).toBe(false);
});

async function renderChatTabs() {
  const scrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = () => {};
  onTestFinished(() => {
    Element.prototype.scrollIntoView = scrollIntoView;
  });
  const session = { id: 'first', title: '帮我制定复习计划', createdAt: '', updatedAt: '' };
  const other = { ...session, id: 'second', title: '课程笔记' };
  useSessions.setState({ lists: { project: [session, other] } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <TabBar
          group={{
            type: 'group',
            id: 'g',
            tabs: ['chat:first', 'chat:second'],
            active: 'chat:first',
          }}
          unfocused={false}
        />
      </QueryClientProvider>,
    ),
  );
  return { session, other };
}

it('网页评注只追加到选中的同名对话，保留原草稿且不发送', async () => {
  const layout = useWorkbenchLayout.getState();
  onTestFinished(() => useWorkbenchLayout.setState(layout));
  const first = { id: 'first', title: '实验报告', createdAt: '', updatedAt: '' };
  useSessions.setState({ lists: { general: [first, { ...first, id: 'second' }] } });
  useWorkbenchLayout.setState({
    root: {
      type: 'group',
      id: 'primary',
      tabs: ['chat:first', 'chat:second', 'browser:general:page'],
      active: 'browser:general:page',
    },
    focus: 'primary',
  });
  const earlier = { quote: '旧引用', comment: '待检查' };
  const comment = { quote: '网页摘录 · https://example.com/', comment: '帮我分析这段' };
  useChatDrafts.getState().update('second', { prompt: '原文', comments: [earlier] });
  const ask = vi.spyOn(api, 'agent:ask');
  const onDone = vi.fn();
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <BrowserCommentTargets comment={comment} onDone={onDone} />
      </QueryClientProvider>,
    ),
  );
  const choices = [...host.querySelectorAll('button')].filter((button) =>
    button.textContent?.includes(first.title),
  );
  expect(choices).toHaveLength(2);
  expect(choices[0]!.textContent).not.toEqual(choices[1]!.textContent);
  await act(async () => choices[1]!.click());
  expect(useChatDrafts.getState().drafts).toEqual({
    second: { prompt: '原文', images: [], comments: [earlier, comment] },
  });
  expect(walkGroups(useWorkbenchLayout.getState().root)[0]?.active).toBe('chat:second');
  expect(onDone).toHaveBeenCalledOnce();
  expect(ask).not.toHaveBeenCalled();
});

it('网页评注选择新建对话时明确请求独立会话，不写入旧草稿', async () => {
  const layout = useWorkbenchLayout.getState();
  onTestFinished(() => useWorkbenchLayout.setState(layout));
  useNavigationStore.setState({ view: 'workbench' });
  useWorkbenchLayout.setState({ ready: true, projectId: null });
  useChatDrafts.getState().update('first', { prompt: '未发送' });
  const comment = { quote: '网页摘录', comment: '这里怎么改？' };
  const create = vi.fn(async () => emptyChat('fresh'));
  api['agent:create-session'] = create;
  const onDone = vi.fn();
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <BrowserCommentTargets comment={comment} onDone={onDone} />
      </QueryClientProvider>,
    ),
  );
  await act(async () =>
    [...host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('新建对话'))!
      .click(),
  );
  expect(create).toHaveBeenCalledExactlyOnceWith({ projectId: null, fresh: true });
  expect(useChatDrafts.getState().drafts).toEqual({
    first: { prompt: '未发送', images: [] },
    fresh: { prompt: '', images: [], comments: [comment] },
  });
  expect(onDone).toHaveBeenCalledOnce();
});

it('标题晚于回答到达时，已打开的项目标签直接显示新标题', async () => {
  const { session, other } = await renderChatTabs();
  expect(host.querySelector('[role="tab"]')?.textContent).toBe(session.title);
  api['agent:list-sessions'] = vi.fn(async () => [{ ...session, title: '复习计划' }, other]);
  await act(async () => listeners['agent:session-title-changed']!({ projectId: 'project' }));
  expect(api['agent:list-sessions']).toHaveBeenCalledExactlyOnceWith({ projectId: 'project' });
  expect(host.querySelector('[role="tab"]')?.textContent).toBe('复习计划');
});

it('恢复未选中的子会话时只查标签信息，打开后跟随子会话标题', async () => {
  const { session, other } = await renderChatTabs();
  const open = vi.spyOn(api, 'agent:open-session');
  api['chat:tabInfo'] = vi.fn(async () => ({ second: { title: '整理讲义', subagent: true } }));
  await act(async () => useSessions.setState({ lists: { project: [session] } }));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const target = host.querySelector('[data-tab="chat:second"]')!;
  expect(api['chat:tabInfo']).toHaveBeenCalledExactlyOnceWith([other.id]);
  expect(open).not.toHaveBeenCalled();
  expect(target.textContent).toBe('整理讲义');
  expect(target.querySelector('[aria-label="子会话"]')).toBeTruthy();
  expect(host.querySelector('[data-tab="chat:first"] [aria-label="子会话"]')).toBeNull();
  await act(async () =>
    useSessions.getState().putChat(other.id, {
      ...emptyChat(other.id),
      subagent: { parentId: session.id, description: '整理第二章讲义' },
    }),
  );
  expect(target.textContent).toBe('整理第二章讲义');
});

it('右键改名只更新点中的会话，保留当前标签和目标会话的草稿', async () => {
  const { session, other } = await renderChatTabs();
  useChatDrafts.getState().update(other.id, { prompt: '未发送的笔记' });
  const run = vi.fn(async () => ({ ...emptyChat(other.id), projectId: 'project' }));
  api['agent:run-command'] = run;
  api['agent:list-sessions'] = async () => [session, { ...other, title: '操作系统' }];
  const target = host.querySelector<HTMLElement>('[data-tab="chat:second"]')!;
  await act(async () => {
    target.dispatchEvent(
      new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }),
    );
  });
  const rename = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => item.textContent === '重命名对话',
  );
  await act(async () => rename!.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  expect(input.value).toBe(other.title);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      '  操作系统  ',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => input.form!.requestSubmit());
  expect(run).toHaveBeenCalledExactlyOnceWith({
    sessionId: other.id,
    name: 'name',
    args: '操作系统',
  });
  expect(target.textContent).toBe('操作系统');
  expect(host.querySelector('[aria-selected="true"]')?.textContent).toBe(session.title);
  expect(useChatDrafts.getState().drafts[other.id]?.prompt).toBe('未发送的笔记');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('点击新对话进入独立的空会话，原会话的草稿仍可继续编辑', async () => {
  await act(async () => root.render(<Home />));
  await act(async () => {
    useSessions.getState().putChat('first', {
      ...emptyChat('first'),
      messages: [{ role: 'assistant' as const, content: '上次的回复' }],
    });
    useChatDrafts.getState().update('first', { prompt: '待补充' });
  });
  const create = vi.fn(async () => emptyChat('fresh'));
  api['agent:create-session'] = create;
  await act(async () => useNavigationStore.getState().openGeneralChat());
  expect(create).toHaveBeenCalledExactlyOnceWith({ projectId: null, fresh: true });
  expect(useSessions.getState().homeSessionId).toBe('fresh');
  const input = () => host.querySelector<HTMLInputElement>('[aria-label="消息输入"]')!;
  expect(input().value).toBe('');

  await act(async () => useNavigationStore.getState().openChat('first', null));
  expect(host.querySelector('[aria-label="对话消息"]')?.textContent).toBe('上次的回复');
  expect(input().value).toBe('待补充');
});

it('从首页进入设置再返回时保留同一个输入框和会话', async () => {
  const open = vi.fn(async () => emptyChat('history'));
  api['agent:open-session'] = open;
  const nav = useNavigationStore.getState();
  nav.openChat('history', null);
  await act(async () => root.render(<Home />));
  const input = host.querySelector('[aria-label="消息输入"]');
  expect(input).toBeInstanceOf(HTMLInputElement);
  await act(async () => nav.navigate('settings'));
  await act(async () => nav.goBack());
  expect(host.querySelector('[aria-label="消息输入"]')).toBe(input);
  expect(open).toHaveBeenCalledExactlyOnceWith({ sessionId: 'history' });
});

it('历史快速切换时延迟返回不能覆盖最新会话，项目历史仍进入项目工作台', async () => {
  await act(async () => root.render(<Home />));
  let resolveOld!: (chat: WorkspaceChat) => void;
  const latest = {
    ...emptyChat('latest'),
    messages: [{ role: 'assistant' as const, content: '最新选中的历史' }],
  };
  useSessions.getState().putChat('latest', latest);
  api['agent:open-session'] = ({ sessionId }: { sessionId: string }) =>
    sessionId === 'slow'
      ? new Promise((resolve) => {
          resolveOld = resolve;
        })
      : Promise.resolve(latest);
  await act(async () => useNavigationStore.getState().openChat('slow', null));
  expect(host.querySelector('[aria-label="消息输入"]')).toBeNull();
  await act(async () => useNavigationStore.getState().openChat('latest', null));
  await act(async () =>
    resolveOld({
      ...emptyChat('slow'),
      messages: [{ role: 'assistant', content: '较早选中的历史' }],
    }),
  );
  expect(host.textContent).toContain('最新选中的历史');
  expect(host.textContent).not.toContain('较早选中的历史');
  expect(useNavigationStore.getState().view).toBe('home');
  await act(async () => useNavigationStore.getState().openChat('project-history', 'project'));
  expect(useNavigationStore.getState().view).toBe('workbench');
  expect(useNavigationStore.getState().projectId).toBe('project');
  expect(useWorkbenchLayout.getState().pendingReveal?.tabs).toEqual(['chat:project-history']);
});

describe('会话命令', () => {
  const sendText = async (text: string) => {
    await act(async () => useChatDrafts.getState().update('first', { prompt: text }));
    await act(async () =>
      host.querySelectorAll('button').forEach((button) => {
        if (button.textContent === '发送') button.click();
      }),
    );
  };

  it('/name 走命令通道、不发给模型，改完重读会话列表让标题生效', async () => {
    const runCommand = vi.fn(async ({ sessionId }: { sessionId: string }) => emptyChat(sessionId));
    api['agent:run-command'] = runCommand;
    const ask = vi.spyOn(api, 'agent:ask');
    await act(async () => root.render(<Home />));
    const list = vi.spyOn(api, 'agent:list-sessions');
    await sendText('  /name  课程周报  ');
    expect(runCommand).toHaveBeenCalledWith({
      sessionId: 'first',
      name: 'name',
      args: '课程周报',
    });
    expect(ask).not.toHaveBeenCalled();
    expect(list).toHaveBeenCalledWith({ projectId: null });
    expect(useChatDrafts.getState().drafts.first?.prompt ?? '').toBe('');
    expect(toasts().at(-1)?.title).toBe('已重命名');
  });

  it('命令失败时提示原因并把输入放回去', async () => {
    api['agent:run-command'] = vi.fn(async () => {
      throw new Error('对话还太短，没有可压缩的内容');
    });
    await act(async () => root.render(<Home />));
    await sendText('/compact 保留结论');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('对话还太短，没有可压缩的内容');
    expect(useChatDrafts.getState().drafts.first?.prompt).toBe('/compact 保留结论');
  });

  it('只是以 / 开头、不是命令的文字照常发给模型', async () => {
    const runCommand = vi.fn();
    api['agent:run-command'] = runCommand;
    const ask = vi.spyOn(api, 'agent:ask');
    await act(async () => root.render(<Home />));
    await sendText('/compactor 是什么');
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'first', text: '/compactor 是什么' }),
    );
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('旁问支持 /name 等基本命令，拒绝嵌套 /btw', async () => {
    const sideChat: WorkspaceChat = {
      ...emptyChat('side'),
      sidechat: { parentId: 'first', title: '新旁问' },
    };
    const runCommand = vi.fn(async () => ({
      ...sideChat,
      sidechat: { parentId: 'first', title: 'hi' },
    }));
    const createSidechat = vi.fn();
    api['agent:run-command'] = runCommand;
    api['agent:create-sidechat'] = createSidechat;
    const ask = vi.spyOn(api, 'agent:ask');
    useSessions.getState().putChat('side', sideChat);

    await act(async () =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <ChatTabSourceProvider source={workbenchChatSource}>
            <ChatTab tabId="sidechat:first:side" />
          </ChatTabSourceProvider>
        </QueryClientProvider>,
      ),
    );

    const sendSideText = async (text: string) => {
      await act(async () => useChatDrafts.getState().update('side', { prompt: text }));
      await act(async () =>
        host.querySelectorAll('button').forEach((button) => {
          if (button.textContent === '发送') button.click();
        }),
      );
    };

    await sendSideText('/name hi');
    expect(runCommand).toHaveBeenCalledWith({ sessionId: 'side', name: 'name', args: 'hi' });
    expect(ask).not.toHaveBeenCalled();
    expect(useChatDrafts.getState().drafts.side?.prompt ?? '').toBe('');
    expect(toasts().at(-1)?.title).toBe('已重命名');

    await sendSideText('/btw 嵌套旁问');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('旁问里不能再发起旁问');
    expect(createSidechat).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
    expect(useChatDrafts.getState().drafts.side?.prompt).toBe('/btw 嵌套旁问');
  });
});
