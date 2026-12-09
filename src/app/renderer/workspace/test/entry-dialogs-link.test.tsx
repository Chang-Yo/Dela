// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DelaApi } from '../../../preload/api';
import type { WorkspaceEntry } from '../../../../modules/workspace/contract';

// 契约客户端在模块加载时取 bridge，须先于导入视图装好；会话镜像也在加载时订阅推送。
const { api, desktop } = vi.hoisted(() => {
  const handlers: Record<string, (input: never) => unknown> = {};
  const subscribe = () => () => {};
  const desktop = {
    bridge: {
      invoke: async (channel: string, input: never) => handlers[channel.split(':')[1]!]!(input),
      subscribe,
    },
  } as unknown as DelaApi;
  window.dela = desktop;
  return { api: handlers, desktop };
});
import { EntryDialogs } from '../entry-dialogs';
import { useWorkspaceStore } from '../../../../modules/workspace/view';
import { useDocumentDrafts } from '../../../../modules/document/view';
import { useWorkbenchLayout } from '../../workbench/layout-store';
import { useTreeState } from '../../navigation/store';
import { updateEntry, canMoveEntry } from '../entry-actions';
import { purgeRemovedEntries } from '../../workbench/removed-cleanup';
import type { TabId } from '../../../../core/protocol/workbench';

function entry(
  id: string,
  kind: WorkspaceEntry['kind'],
  parentId: string | null = null,
): WorkspaceEntry {
  return { id, name: id, kind, parentId, updatedAt: '2026-10-19' };
}

const workspace = {
  directory: '/tmp/dela',
  entries: [
    entry('课程项目', 'project'),
    entry('子文件夹', 'folder', '课程项目'),
    entry('附件目录', 'folder', '子文件夹'),
    entry('嵌套项目', 'project', '子文件夹'),
    entry('嵌套笔记', 'file', '嵌套项目'),
    entry('第二项目', 'project'),
    entry('隐藏项目', 'project'),
    { ...entry('远程项目', 'project'), remoteId: 'ssh-1' },
    entry('普通文件夹', 'folder'),
  ],
};
let root: Root;
let container: HTMLDivElement;
const create = vi.fn(async (input) => ({ ...entry('created', input.kind), ...input }));
const exportToProject = vi.fn(async () => entry('copied.pdf', 'file'));
const state = vi.fn(async () => workspace);

Object.assign(api, { create, state, exportToProject });
const scrollIntoView = Element.prototype.scrollIntoView;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  useWorkspaceStore.setState({ workspace, loaded: true, error: null });
  window.dela = desktop;
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.dela;
  Element.prototype.scrollIntoView = scrollIntoView;
  vi.unstubAllGlobals();
  useDocumentDrafts.setState({
    drafts: {},
    openKeys: [],
    saving: {},
    loading: {},
    scheduledSaves: {},
  });
});

async function render(initialTarget?: string) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <EntryDialogs
          request={{ action: 'link', id: 'source:canvas-file:123', initialTarget }}
          onClose={() => {}}
        />
      </QueryClientProvider>,
    ),
  );
}

async function submit() {
  await act(async () =>
    document
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  );
}

it.each([
  ['附件目录', '课程项目'],
  ['嵌套笔记', '嵌套项目'],
  ['第二项目', '第二项目'],
])('links from %s to its nearest project root %s', async (initialTarget, parentId) => {
  await render(initialTarget);
  expect(document.querySelector('[role="combobox"]')?.textContent).toBe(parentId);
  await submit();
  expect(exportToProject).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      parentId,
      sourceId: 'canvas-file:123',
    }),
  );
});

it.each([undefined, '普通文件夹', 'missing', '远程项目'])(
  'requires a project choice for initial target %s',
  async (initialTarget) => {
    await render(initialTarget);
    expect(document.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    await submit();
    expect(create).not.toHaveBeenCalled();
  },
);

it('clears an unavailable project target instead of silently using the workspace root', async () => {
  await render('课程项目');
  await act(async () =>
    useWorkspaceStore.setState({
      workspace: {
        ...workspace,
        entries: workspace.entries.filter((item) => item.id !== '课程项目'),
      },
    }),
  );
  await submit();
  expect(create).not.toHaveBeenCalled();
});

it.each([false, true])(
  '本地与远端共用移动后的草稿、标签和树状态更新：remote=%s',
  async (remote) => {
    const prefix = remote ? '11111111-1111-4111-8111-111111111111:' : '';
    const from = `${prefix}/repo/docs`;
    const to = `${prefix}/repo/renamed`;
    const child = `${from}/note.md`;
    const sibling = `${prefix}/repo/docs-other/note.md`;
    const draft = {
      content: { title: 'note.md', format: 'markdown' as const, revision: 'r1' },
      text: 'new',
      saved: 'old',
      saving: false,
      error: null,
    };
    useDocumentDrafts.setState({
      drafts: { [child]: draft, [sibling]: draft },
      openKeys: [child, sibling],
    });
    useWorkbenchLayout.setState({
      root: {
        type: 'group',
        id: 'primary',
        tabs: [`document:${child}`, `document:${sibling}`] as TabId[],
        active: `document:${child}`,
      },
    });
    useTreeState.setState({ expanded: [from], selected: child });
    const save = vi.fn(async () => 'r2');
    const update = vi.fn(async () => ({ id: to, fromPath: from, toPath: to }));
    api.saveNote = save;
    api.update = update;
    await updateEntry(from, { name: 'renamed' });
    expect(save).toHaveBeenCalledExactlyOnceWith({ id: child, text: 'new', revision: 'r1' });
    expect(update).toHaveBeenCalledWith({ id: from, patch: { name: 'renamed' } });
    expect(useDocumentDrafts.getState().drafts[`${to}/note.md`]?.text).toBe('new');
    expect(useDocumentDrafts.getState().drafts[sibling]).toBe(draft);
    expect(useTreeState.getState()).toMatchObject({ expanded: [to], selected: `${to}/note.md` });
    expect(useWorkbenchLayout.getState().root).toMatchObject({
      tabs: [`document:${to}/note.md`, `document:${sibling}`],
    });
  },
);

it('移除项目只关闭该远端项目文档，保留其他远端和仍在磁盘上的本地文档', () => {
  const kept = '11111111-1111-4111-8111-111111111111';
  const removed = '22222222-2222-4222-8222-222222222222';
  const local: TabId = 'document:/local/deep/note.md';
  const remote: TabId = `document:${kept}:/repo/deep/note.md`;
  const deleted: TabId = `document:${removed}:/repo/note.md`;
  useWorkbenchLayout.setState({
    root: { type: 'group', id: 'primary', tabs: [local, remote, deleted], active: local },
  });
  purgeRemovedEntries(new Set([kept]));
  expect(useWorkbenchLayout.getState().root).toMatchObject({ tabs: [local, remote] });
});

it.each([false, true])(
  '删除使用同一入口和明确的确认，只关闭目标目录文档：remote=%s',
  async (remote) => {
    const prefix = remote ? '11111111-1111-4111-8111-111111111111:' : '';
    const id = `${prefix}/repo/docs`;
    const child = `${id}/note.md`;
    const sibling = `${prefix}/repo/docs-other/note.md`;
    const item = { ...entry(id, 'folder'), path: '/repo/docs', remoteId: remote ? 'ssh-1' : null };
    const remove = vi.fn(async () => {});
    api.inspectEntry = async () => item;
    api.remove = remove;
    const draft = {
      content: { title: 'note.md', format: 'markdown' as const, revision: 'r1' },
      text: 'saved',
      saved: 'saved',
      saving: false,
      error: null,
    };
    useDocumentDrafts.setState({
      drafts: { [child]: draft, [sibling]: draft },
      openKeys: [child, sibling],
    });
    useWorkbenchLayout.setState({
      root: {
        type: 'group',
        id: 'primary',
        tabs: [`document:${child}`, `document:${sibling}`] as TabId[],
        active: `document:${child}`,
      },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <EntryDialogs request={{ action: 'remove', id }} onClose={() => {}} />
        </QueryClientProvider>,
      ),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      remote ? '不会进入回收站，无法恢复' : '移至系统回收站',
    );
    expect(remove).not.toHaveBeenCalled();
    await submit();
    expect(remove).toHaveBeenCalledExactlyOnceWith(id);
    expect(useWorkbenchLayout.getState().root).toMatchObject({ tabs: [`document:${sibling}`] });
    expect(useDocumentDrafts.getState().drafts[child]).toBeUndefined();
    expect(useDocumentDrafts.getState().drafts[sibling]).toBe(draft);
    client.clear();
  },
);

it('远端拖拽可进入同项目目录和根目录，拒绝自身后代和跨项目目标', () => {
  const project = {
    ...entry('11111111-1111-4111-8111-111111111111', 'project'),
    path: '/repo',
    remoteId: 'ssh',
  };
  const id = `${project.id}:/repo/docs`;
  expect(canMoveEntry([project], id, project.id)).toBe(true);
  expect(canMoveEntry([project], id, `${project.id}:/repo/other`)).toBe(true);
  expect(canMoveEntry([project], id, `${id}/nested`)).toBe(false);
  expect(canMoveEntry([project], id, '/local')).toBe(false);
});

it.each([false, true])('移动位置选择器通过共同目录入口浏览目标：remote=%s', async (remote) => {
  const projectId = '11111111-1111-4111-8111-111111111111';
  const prefix = remote ? `${projectId}:` : '';
  const parentId = remote ? projectId : '/repo';
  const source = {
    ...entry(`${prefix}/repo/docs`, 'folder', parentId),
    path: '/repo/docs',
    remoteId: remote ? 'ssh-1' : null,
  };
  const parent = { ...entry(parentId, 'project'), path: '/repo', remoteId: source.remoteId };
  const target = {
    ...entry(`${prefix}/repo/target`, 'folder', parentId),
    name: 'target',
    path: '/repo/target',
    remoteId: source.remoteId,
  };
  useWorkspaceStore.setState({ workspace: { directory: '/repo', entries: [parent] } });
  api.inspectEntry = async (id: string) => [source, parent, target].find((item) => item.id === id)!;
  const list = vi.fn(async (id: string) => (id === parentId ? [source, target] : []));
  api.listDirectory = list;
  const update = vi.fn(async () => ({ id: `${target.id}/docs` }));
  api.update = update;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <EntryDialogs
          request={{ action: 'move', id: source.id, initialTarget: source.id }}
          onClose={() => {}}
        />
      </QueryClientProvider>,
    ),
  );
  for (let step = 0; step < 3; step += 1)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  expect(list).toHaveBeenCalledWith(parentId);
  const button = [...document.querySelectorAll('button')].find(
    (item) => item.textContent === 'target',
  )!;
  expect(button).toBeTruthy();
  await act(async () => button.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await submit();
  expect(update).toHaveBeenCalledExactlyOnceWith({ id: source.id, patch: { parentId: target.id } });
  client.clear();
});
