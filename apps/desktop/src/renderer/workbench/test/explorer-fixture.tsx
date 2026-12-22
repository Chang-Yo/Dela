import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, vi } from 'vitest';
import type { WorkspaceEntry, WorkspaceState } from '../../../modules/workspace/contract';

// 契约客户端在模块加载时取 bridge，须先于导入视图装好；会话镜像也在加载时订阅推送。
const { api, desktop, mediaStub } = vi.hoisted(() => {
  const handlers: Record<string, (input: never) => unknown> = {};
  const subscribe = () => () => {};
  const desktop = {
    bridge: {
      // 远程连接与通道状态随目录树加载，这里的用例不依赖它们。
      invoke: async (channel: string, input: never) =>
        channel.startsWith('remotes:') || channel === 'apps:list'
          ? []
          : handlers[channel.split(':')[1]!]?.(input),
      subscribe,
    },
  } as unknown as NonNullable<typeof window.dela>;
  window.dela = desktop;
  // explorer-state 在模块求值时就调 window.matchMedia，jsdom 没有这个 API。
  const mediaStub = () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal('matchMedia', mediaStub);
  // Radix 的浮层要量尺寸；jsdom 没有 ResizeObserver。
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  return { api: handlers, desktop, mediaStub };
});
import { useTreeState } from '../../navigation/store';
import { useWorkspaceStore } from '../../../modules/workspace/view';
import { WorkbenchExplorer } from '../WorkbenchExplorer';

// 让 act 在断言前处理目录查询的通知。
notifyManager.setScheduler(queueMicrotask);

let container: HTMLDivElement;
let root: Root;

const remoteProject: WorkspaceEntry = {
  id: '11111111-1111-4111-8111-111111111111',
  parentId: null,
  name: '远端项目',
  kind: 'project',
  path: '/home/u/proj',
  remoteId: 'r-1',
  updatedAt: '2026-10-09T00:00:00.000Z',
};

const localProject: WorkspaceEntry = {
  id: 'p-local',
  parentId: null,
  name: '本地项目',
  kind: 'project',
  path: 'D:/dela/workspace/本地项目',
  remoteId: null,
  updatedAt: '2026-10-09T00:00:00.000Z',
};

const localFolder: WorkspaceEntry = {
  id: 'f-local',
  parentId: 'p-local',
  name: '资料',
  kind: 'folder',
  path: 'D:/dela/workspace/本地项目/资料',
  remoteId: null,
  updatedAt: '2026-10-09T00:00:00.000Z',
};

const workspace: WorkspaceState = {
  entries: [remoteProject, localProject],
  directory: 'D:/dela',
};

beforeEach(() => {
  vi.stubGlobal('matchMedia', mediaStub);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // 选中行会滚进视口；jsdom 没有 scrollIntoView。
  Element.prototype.scrollIntoView = () => {};
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  delete window.dela;
  for (const name of Object.keys(api)) delete api[name];
  useWorkspaceStore.setState({ workspace, loaded: true, error: null });
  useTreeState.setState({
    expanded: useTreeState.getInitialState().expanded,
    query: null,
    selected: null,
    pendingCreate: null,
    clipboard: null,
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const newButton = () => document.querySelector<HTMLElement>('[aria-label="新建"]');
const collapseButton = () => document.querySelector('[aria-label="全部收起"]');
const blank = () => document.querySelector<HTMLElement>('#workspace-explorer > .overflow-y-auto')!;

const nameInput = () => document.querySelector<HTMLInputElement>('[aria-label="新文件名称"]');

async function render(projectId: string | null, activeDocKey: string | null = null) {
  const onAction = vi.fn();
  const onCreated = vi.fn();
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <WorkbenchExplorer
          activeDocKey={activeDocKey}
          onAction={onAction}
          onCreated={onCreated}
          onOpenDocument={() => {}}
          onOpenToSide={() => {}}
          projectId={projectId}
        />
      </QueryClientProvider>,
    ),
  );
  return { onAction, onCreated };
}

const treeRow = (label: string) =>
  [...document.querySelectorAll('[role="treeitem"]')].find(
    (el) => el.getAttribute('aria-label') === label,
  );

export {
  api,
  desktop,
  workspace,
  localProject,
  localFolder,
  collapseButton,
  blank,
  nameInput,
  render,
  treeRow,
  container,
  remoteProject,
  newButton,
  root,
};
