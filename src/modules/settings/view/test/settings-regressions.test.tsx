// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LlmProviderView, LlmSaveInput, LlmVerifyResult } from '../../../../core/protocol/llm';
import type { FeedbackInput } from '../../contract';
import { legalLinks } from '../../contract';

// 契约客户端在模块加载时取 bridge，须先于导入页面装好；设置用例替换 invoke 的实现，
// 模型用例经 stubLlm 按通道登记 handler。
const { api, bridge, invoke } = vi.hoisted(() => {
  const api: Record<string, (input: never) => unknown> = {};
  const invoke = vi.fn();
  const bridge = { invoke, subscribe: () => () => {} };
  window.dela = { bridge } as unknown as NonNullable<typeof window.dela>;
  return { api, bridge, invoke };
});
import { AboutSection } from '../AboutSection';
import { FeedbackDialog } from '../FeedbackDialog';
import { LlmSection } from '../agent/LlmSection';
import { McpTab } from '../agent/McpTab';
import { DemosSection } from '../DemosSection';
import { GeneralSection } from '../GeneralSection';
import { StorageSection } from '../StorageSection';
import { releaseDemos } from '../../../update/view';
import { dismissToast, toasts } from '../../../../ui/toast';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string, input: never) => api[channel]!(input));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  for (const channel of Object.keys(api)) delete api[channel];
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  for (const toast of toasts()) dismissToast(toast.id);
  delete window.dela;
  vi.unstubAllGlobals();
});

it('登录项等待系统批准时保持关闭、说明原因，批准后可重试开启', async () => {
  const message = '请在 macOS「系统设置 › 通用 › 登录项」中允许 Dela，然后返回重试。';
  const setOpenAtLogin = vi.fn().mockRejectedValueOnce(new Error(message)).mockResolvedValue(true);
  const routes: Record<string, (input: unknown) => unknown> = {
    'settings:openAtLogin': () => false,
    'settings:setOpenAtLogin': setOpenAtLogin,
    'settings:agentProxy': () => ({ mode: 'off', url: '' }),
    'settings:usageStatistics': () => ({ enabled: true, available: false }),
    'settings:openWithMenu': () => ({ enabled: false, available: false }),
    'settings:taskNotifications': () => ({ failed: true, completed: false }),
  };
  invoke.mockImplementation(async (channel: string, input: unknown) => routes[channel]?.(input));
  window.dela = { platform: 'darwin' } as unknown as NonNullable<typeof window.dela>;
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <GeneralSection />
      </QueryClientProvider>,
    ),
  );
  await settle();
  const toggle = container.querySelector<HTMLButtonElement>('[aria-label="开机自启动"]')!;
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  await act(async () => toggle.click());
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(toggle.disabled).toBe(false);
  expect(toasts()).toEqual([expect.objectContaining({ variant: 'error', description: message })]);
  await act(async () => toggle.click());
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(setOpenAtLogin).toHaveBeenNthCalledWith(1, true);
  expect(setOpenAtLogin).toHaveBeenNthCalledWith(2, true);
});

it('关于设置可关闭使用统计，保存失败时保留原来的状态并提示', async () => {
  window.dela = { bridge } as unknown as NonNullable<typeof window.dela>;
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error('写入失败'))
    .mockResolvedValue({ enabled: false, available: true });
  api['settings:usageStatistics'] = () => ({ enabled: true, available: true });
  api['settings:setUsageStatistics'] = save;
  api['browser:openExternal'] = () => undefined;
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <AboutSection />
      </QueryClientProvider>,
    ),
  );
  await settle();
  const toggle = container.querySelector<HTMLButtonElement>('[aria-label="使用统计"]')!;
  const info = container.querySelector<HTMLButtonElement>('[aria-label="使用统计说明"]')!;
  expect(info.getAttribute('aria-expanded')).toBe('false');
  await act(async () => info.click());
  expect(info.getAttribute('aria-expanded')).toBe('true');
  expect(save).not.toHaveBeenCalled();
  await act(async () => info.click());
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  await act(async () => toggle.click());
  await settle();
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(toasts()).toEqual([expect.objectContaining({ variant: 'error' })]);
  await act(async () => toggle.click());
  await settle();
  expect(save).toHaveBeenLastCalledWith(false);
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  const termsLink = container.querySelector<HTMLAnchorElement>('[data-setting-id="terms"]')!;
  const privacyLink = container.querySelector<HTMLAnchorElement>('[data-setting-id="privacy"]')!;
  await act(async () => termsLink.click());
  await act(async () => privacyLink.click());
  expect(invoke).toHaveBeenCalledWith('browser:openExternal', legalLinks.terms);
  expect(invoke).toHaveBeenCalledWith('browser:openExternal', legalLinks.privacy);
});

it('右键菜单开关只在 Windows 安装版可用，不可用时禁用并说明原因', async () => {
  window.dela = { bridge } as unknown as NonNullable<typeof window.dela>;
  api['settings:openAtLogin'] = () => false;
  api['settings:agentProxy'] = () => ({ mode: 'off', url: '' });
  api['settings:openWithMenu'] = () => ({ enabled: false, available: false });
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <GeneralSection />
      </QueryClientProvider>,
    ),
  );
  await settle();
  const toggle = container.querySelector<HTMLButtonElement>('[aria-label="在 Dela 中打开"]')!;
  expect(toggle.disabled).toBe(true);
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(container.textContent).toContain('仅 Windows 安装版可用。');
});

it('Windows 安装版可以保存右键菜单开关，失败时保留原状态并提示', async () => {
  window.dela = { bridge } as unknown as NonNullable<typeof window.dela>;
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error('写入右键菜单失败，请重试。'))
    .mockResolvedValue({ enabled: true, available: true });
  api['settings:openAtLogin'] = () => false;
  api['settings:agentProxy'] = () => ({ mode: 'off', url: '' });
  api['settings:openWithMenu'] = () => ({ enabled: false, available: true });
  api['settings:setOpenWithMenu'] = save;
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <GeneralSection />
      </QueryClientProvider>,
    ),
  );
  await settle();
  const toggle = container.querySelector<HTMLButtonElement>('[aria-label="在 Dela 中打开"]')!;
  expect(toggle.disabled).toBe(false);
  await act(async () => toggle.click());
  await settle();
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(toasts()).toEqual([expect.objectContaining({ variant: 'error' })]);
  await act(async () => toggle.click());
  await settle();
  expect(save).toHaveBeenLastCalledWith(true);
  expect(toggle.getAttribute('aria-checked')).toBe('true');
});

it('功能演示支持海报外链和按需播放视频，不改变更新概览的已读状态', async () => {
  window.dela = { bridge } as unknown as NonNullable<typeof window.dela>;
  api['browser:openExternal'] = vi.fn();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const lastSeen = localStorage.getItem('dela.release-notes.last-seen');
  await act(async () => root.render(<DemosSection />));
  await vi.waitFor(async () => {
    await settle();
    expect(container.querySelectorAll('h2')).toHaveLength(releaseDemos.length);
  });
  expect([...container.querySelectorAll('h2')].map((heading) => heading.textContent)).toEqual(
    releaseDemos.map((demo) => demo.title),
  );
  const videos = [...container.querySelectorAll('video')];
  expect(videos).toHaveLength(releaseDemos.filter((demo) => demo.video).length);
  expect(videos.every((video) => !video.autoplay && video.preload === 'none')).toBe(true);

  const poster = releaseDemos.find((demo) => !demo.video && demo.downloadUrl)!;
  expect(container.querySelector(`img[alt="${poster.title}"]`)?.getAttribute('src')).toBe(
    poster.image,
  );
  const info = container.querySelector<HTMLButtonElement>(`[aria-label="${poster.title}说明"]`)!;
  await act(async () => info.click());
  expect(document.body.textContent).toContain(poster.description);
  const download = document.querySelector<HTMLAnchorElement>(`a[href="${poster.downloadUrl}"]`)!;
  await act(async () => download.click());
  expect(invoke).toHaveBeenCalledWith('browser:openExternal', poster.downloadUrl);
  await act(async () => info.click());

  const pause = vi.spyOn(videos[0]!, 'pause').mockImplementation(() => {});
  await act(async () => {
    videos[0]!.dispatchEvent(new Event('play'));
    videos[1]!.dispatchEvent(new Event('play'));
  });
  expect(pause).toHaveBeenCalledOnce();
  expect(localStorage.getItem('dela.release-notes.last-seen')).toBe(lastSeen);
});

function button(text: string): HTMLButtonElement {
  const element = [...container.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === text,
  );
  if (!element) throw new Error(`Missing button: ${text}`);
  return element;
}

function stubLlm(handlers: Record<string, (input: never) => unknown>) {
  for (const [name, handler] of Object.entries(handlers)) api[`llm:${name}`] = handler;
  window.dela = { bridge } as unknown as NonNullable<typeof window.dela>;
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

async function renderLlm() {
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <LlmSection />
      </QueryClientProvider>,
    ),
  );
  await settle();
}

async function fill(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('反馈重试复用回执，修改正文后换用新回执', async () => {
  window.dela = { bridge } as unknown as NonNullable<typeof window.dela>;
  api['settings:feedbackHistory'] = () => [];
  const submit = vi
    .fn<(input: FeedbackInput) => Promise<number>>()
    .mockRejectedValue(new Error('offline'));
  api['settings:submitFeedback'] = submit;
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <FeedbackDialog onClose={vi.fn()} />
      </QueryClientProvider>,
    ),
  );
  const text = document.querySelector('textarea')!;
  const send = async () => {
    await act(async () => text.form!.requestSubmit());
    await settle();
    return submit.mock.lastCall![0].receipt;
  };
  await fill(text, '课表空白');
  const receipt = await send();
  expect(await send()).toBe(receipt);
  await fill(text, '切换周次后课表空白');
  expect(await send()).not.toBe(receipt);
  expect(submit).toHaveBeenCalledTimes(3);
});

it('展开反馈才读取截图和标记当前回复，返回表单保留草稿', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  window.dela = { bridge } as unknown as NonNullable<typeof window.dela>;
  const images = vi.fn().mockResolvedValue(['data:image/jpeg;base64,/9j/']);
  const read = vi.fn();
  const record = {
    id: 7,
    type: 'bug',
    content: '打开课表',
    status: 'processing',
    createdAt: 1,
    reply: '已复现',
    replyUpdatedAt: 20,
    replyReadAt: 0,
  };
  api['settings:feedbackHistory'] = () => [record];
  api['settings:feedbackImages'] = images;
  api['settings:readFeedbackReply'] = read;
  api['settings:refreshFeedback'] = () => [{ id: 7, status: 'processing', newReply: false }];
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <FeedbackDialog onClose={vi.fn()} />
      </QueryClientProvider>,
    ),
  );
  await settle();
  await fill(document.querySelector('textarea')!, '尚未提交');
  const click = async (selector: string) => {
    await act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());
    await settle();
  };
  await click('[data-slot="dialog-footer"] button');
  expect(images).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  await click('article button[aria-expanded="false"]');
  expect(images).toHaveBeenCalledWith(7);
  expect(read).toHaveBeenCalledWith({ id: 7, replyUpdatedAt: 20 });
  expect(document.querySelector('article')?.textContent).toContain(record.content);
  expect(document.querySelector('article')?.textContent).toContain(record.reply);
  await click('[aria-label="刷新反馈记录"]');
  expect(toasts()).toHaveLength(1);
  await click('[data-slot="dialog-header"] button:not([aria-label])');
  expect(document.querySelector('textarea')?.value).toBe('尚未提交');
});

it('discards model detection results after the API address changes', async () => {
  const provider: LlmProviderView = {
    id: 'a',
    name: 'Provider A',
    baseUrl: 'https://example.com',
    models: ['existing'],
    piProvider: null,
    enabled: true,
  };
  let finish!: (result: LlmVerifyResult) => void;
  stubLlm({
    catalog: async () => [],
    list: async () => [provider],
    verify: () =>
      new Promise<LlmVerifyResult>((resolve) => {
        finish = resolve;
      }),
  });
  await renderLlm();
  await act(async () => button('检测模型').click());
  await fill(
    container.querySelector<HTMLInputElement>('input[type="url"]')!,
    'https://other.example',
  );
  await act(async () => finish({ ok: true, message: 'old result', models: ['old-model'] }));
  expect(container.textContent).not.toContain('old result');
});

it('keeps the current provider and its draft when an earlier save finishes', async () => {
  const provider = (id: string, name: string): LlmProviderView => ({
    id,
    name,
    baseUrl: 'https://example.com',
    models: ['model'],
    piProvider: null,
    enabled: true,
  });
  const a = provider('a', 'Provider A');
  const b = provider('b', 'Provider B');
  let finishSave!: (saved: LlmProviderView) => void;
  stubLlm({
    catalog: async () => [],
    list: async () => [a, b],
    save: () =>
      new Promise<LlmProviderView>((resolve) => {
        finishSave = resolve;
      }),
  });
  await renderLlm();
  // 编辑态即时保存：名称失焦触发保存并挂起，此时切换提供商并输入草稿。
  const nameA = container.querySelector<HTMLInputElement>('input')!;
  await act(async () => nameA.focus());
  await fill(nameA, 'A renamed');
  await act(async () => nameA.blur());
  // 列表行按钮含首字母块，按包含匹配提供商名。
  await act(async () =>
    [...container.querySelectorAll('button')]
      .find((item) => item.textContent?.includes('Provider B'))!
      .click(),
  );
  const nameInput = container.querySelector<HTMLInputElement>('input')!;
  await fill(nameInput, 'B draft');
  expect(nameInput.value).toBe('B draft');
  await act(async () => finishSave(a));
  expect(container.querySelector('button[aria-current="true"]')?.textContent).toContain(
    'Provider B',
  );
  expect(container.querySelector<HTMLInputElement>('input')?.value).toBe('B draft');
});

it('adopts the versioned API base discovered while creating a provider', async () => {
  let saved: LlmSaveInput | undefined;
  stubLlm({
    catalog: async () => [],
    list: async () => [],
    verify: async () => ({
      ok: true,
      message: '连接成功，发现 1 个模型',
      models: ['mimo-v2.6-flash'],
      baseUrl: 'http://192.168.60.110:13000/v1',
    }),
    save: async (input: LlmSaveInput) => {
      saved = input;
      return { ...input, id: 'new', piProvider: null, enabled: true };
    },
  });
  await renderLlm();
  await act(async () => button('添加服务商').click());
  await fill(container.querySelector<HTMLInputElement>('input')!, '自建网关');
  await fill(
    container.querySelector<HTMLInputElement>('input[type="url"]')!,
    'http://192.168.60.110:13000/',
  );
  await fill(container.querySelector<HTMLInputElement>('input[type="password"]')!, 'test-only');
  await act(async () => button('检测模型').click());
  expect(container.querySelector<HTMLInputElement>('input[type="url"]')!.value).toBe(
    'http://192.168.60.110:13000/v1',
  );
  await act(async () => button('一键导入').click());
  await act(async () => button('保存').click());
  expect(saved?.baseUrl).toBe('http://192.168.60.110:13000/v1');
});

it('项目与数据设置展示日志通道信息并可打开日志目录', async () => {
  window.dela = { bridge } as unknown as NonNullable<typeof window.dela>;
  const openLogDirectory = vi.fn().mockResolvedValue(undefined);
  api['settings:cacheSize'] = () => 0;
  api['settings:logInfo'] = () => ({
    directory: 'C:\\Users\\demo\\.dela\\logs\\dev',
    channel: 'dev',
    level: 'debug',
  });
  api['settings:openLogDirectory'] = openLogDirectory;
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <StorageSection views={[]} />
      </QueryClientProvider>,
    ),
  );
  await settle();
  expect(container.textContent).toContain('运行日志');
  expect(container.textContent).toContain('开发版日志（debug）');
  await act(async () => button('打开日志目录').click());
  expect(openLogDirectory).toHaveBeenCalledOnce();
});

it('MCP 按服务来源分组，复制配置时只导出选中的内置服务', async () => {
  window.dela = { bridge } as unknown as NonNullable<typeof window.dela>;
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const state = {
    transport: 'stdio',
    enabled: true,
    status: 'disconnected',
    hasLogin: false,
    hasHeaders: false,
    error: null,
    toolCount: null,
  };
  api['capabilities:listMcpServers'] = () => [
    { ...state, id: 'dela-a', name: 'dela-a' },
    {
      ...state,
      id: 'dela-b',
      name: 'dela-b',
      builtin: 'B',
      toolCount: 1,
      tools: [{ name: 'query_course', description: '获取课程列表' }],
    },
    {
      ...state,
      id: 'other',
      name: 'other',
      status: 'connected',
      toolCount: 1,
      tools: [{ name: 'echo', description: '回显消息' }],
    },
  ];
  const json = JSON.stringify({ mcpServers: { 'dela-b': { command: 'test' } } });
  const exportConfig = vi.fn().mockResolvedValue(json);
  api['capabilities:builtinMcpConfig'] = exportConfig;
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <McpTab />
      </QueryClientProvider>,
    ),
  );
  await settle();
  const external = container.querySelector('[aria-label="编辑 dela-a"]')!.closest('section');
  const copy = container.querySelector<HTMLButtonElement>(
    '[aria-label="复制 dela-b 的 MCP 配置"]',
  )!;
  expect(external).toBe(container.querySelector('[aria-label="编辑 other"]')!.closest('section'));
  expect(copy.closest('section')).not.toBe(external);
  const builtin = copy.closest('section')!;
  const toggle = builtin.querySelector<HTMLButtonElement>(
    'button[aria-expanded][type="button"]:not([aria-haspopup])',
  )!;
  const externalToggles = external!.querySelectorAll<HTMLButtonElement>('button[aria-expanded]');
  expect(externalToggles).toHaveLength(1);
  await act(async () => toggle.click());
  expect(builtin.textContent).toContain('query_course');
  expect(builtin.textContent).toContain('获取课程列表');
  await act(async () => externalToggles[0]!.click());
  expect(external?.textContent).toContain('回显消息');
  await act(async () => toggle.click());
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(externalToggles[0]?.getAttribute('aria-expanded')).toBe('true');
  const info = container.querySelector<HTMLButtonElement>('[aria-label="内置服务说明"]')!;
  expect(info.closest('section')).toBe(copy.closest('section'));
  await act(async () => info.click());
  expect(info.getAttribute('aria-expanded')).toBe('true');
  await act(async () => info.click());
  await act(async () => copy.click());
  expect(exportConfig).toHaveBeenCalledWith('dela-b');
  expect(writeText).toHaveBeenCalledWith(json);
});
