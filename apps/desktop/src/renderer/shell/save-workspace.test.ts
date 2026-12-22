// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest';

// 契约客户端在模块加载时取 bridge，须先于导入 store 装好；运行镜像也在加载时订阅推送。
const invoke = vi.hoisted(() => {
  const invoke = vi.fn();
  const subscribe = () => () => {};
  window.dela = {
    bridge: { invoke, subscribe },
  } as unknown as NonNullable<typeof window.dela>;
  return invoke;
});
const views = vi.hoisted(() => [] as { beforeInstall(): Promise<void> }[]);
vi.mock('../../bootstrap/views', () => ({ views }));
import { useDocumentDrafts } from '../../modules/document/view';
import { runUpdateAction, useUpdateState } from '../../modules/update/view';
import { registerChatAttachmentCheck, useChatDrafts, useRuns } from '../../modules/chat/view';
import { useWorkbenchLayout } from '../workbench/layout-store';
import { saveWorkspace } from './save-workspace';
import { dismissToast, toasts } from '@dela-internal/components/toaster';

const originalSave = useDocumentDrafts.getState().save;
let install: Mock<() => Promise<unknown>>;
let saveLayout: () => Promise<unknown>;
let releases: (() => void)[];

beforeEach(() => {
  vi.resetAllMocks();
  releases = [];
  views.length = 0;
  install = vi.fn(async () => ({}));
  saveLayout = async () => {};
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'update:install') return install();
    if (channel === 'workspace:saveLayout') return saveLayout();
  });
  useDocumentDrafts.setState({ drafts: {} });
  useChatDrafts.setState({ drafts: { session: { prompt: '未发送文字' } } });
  useWorkbenchLayout.setState({ ready: false });
  useUpdateState.setState({ preparingInstall: false, beforeInstall: saveWorkspace });
  useRuns.setState({ bySession: {} });
});

afterEach(() => {
  for (const release of releases) release();
  useDocumentDrafts.setState({ drafts: {}, save: originalSave });
  useChatDrafts.setState({ drafts: {} });
  useRuns.setState({ bySession: {} });
  for (const toast of toasts()) dismissToast(toast.id);
  useUpdateState.setState({ preparingInstall: false });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('保存所有文件和模块草稿、写入聊天与布局后才安装', async () => {
  const order: string[] = [];
  useDocumentDrafts.setState({
    drafts: {
      a: { content: { title: 'a', format: 'text' }, text: 'a', saving: false, error: null },
      b: { content: { title: 'b', format: 'text' }, text: 'b', saving: false, error: null },
    },
    save: async (key) => {
      order.push(key);
      const drafts = useDocumentDrafts.getState().drafts;
      const draft = drafts[key]!;
      useDocumentDrafts.setState({
        drafts: { ...drafts, [key]: { ...draft, content: { ...draft.content, text: draft.text } } },
      });
      return true;
    },
  });
  for (const name of ['first', 'second']) {
    views.push({
      async beforeInstall() {
        order.push(name);
      },
    });
  }
  useWorkbenchLayout.setState({ ready: true });
  install = vi.fn(async () => {
    expect(useUpdateState.getState().preparingInstall).toBe(true);
    expect(JSON.parse(localStorage.getItem('dela.session.drafts')!)).toEqual({
      session: { prompt: '未发送文字' },
    });
    order.push('install');
    return {};
  });
  saveLayout = async () => order.push('layout');
  expect(await runUpdateAction('install')).toBe(true);
  expect(order).toEqual(['a', 'b', 'first', 'second', 'layout', 'install']);
  expect(useUpdateState.getState().preparingInstall).toBe(false);
});

it.each(['module', 'layout', 'storage', 'attachment', 'image', 'run'])(
  '%s 未能安全保存时不安装，并解除编辑锁',
  async (failure) => {
    if (failure === 'module')
      views.push({
        async beforeInstall() {
          throw new Error('draft');
        },
      });
    if (failure === 'layout') {
      useWorkbenchLayout.setState({ ready: true });
      saveLayout = async () => {
        throw new Error('disk');
      };
    }
    if (failure === 'storage')
      vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
        throw new Error('quota');
      });
    if (failure === 'attachment') releases.push(registerChatAttachmentCheck(() => true));
    if (failure === 'image')
      useChatDrafts.setState({
        drafts: {
          session: {
            prompt: '',
            images: [{ id: '11111111-1111-4111-8111-111111111111', name: 'image' }],
          },
        },
      });
    if (failure === 'run')
      useRuns.setState({ bySession: { session: { runId: 'run', status: 'running' } } });
    expect(await runUpdateAction('install')).toBe(false);
    expect(install).not.toHaveBeenCalled();
    expect(useUpdateState.getState().preparingInstall).toBe(false);
    expect(toasts()[0]?.variant).toBe('error');
    if (failure === 'image') {
      expect(await runUpdateAction('install')).toBe(false);
      expect(install).not.toHaveBeenCalled();
    }
  },
);

it('安装器启动失败的返回快照不当作成功', async () => {
  install = vi.fn(async () => ({ phase: 'error', failedAt: 'install', reason: 'failed' }));
  expect(await runUpdateAction('install')).toBe(false);
});
