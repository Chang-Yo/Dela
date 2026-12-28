// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceEntry, WorkspaceState } from '../../../modules/workspace/contract';
import { useWorkspaceStore, workspaceClient } from '../../../modules/workspace/view';
import { createDefaultLayout } from '../workbench/layout-schema';
import { useWorkbenchLayout } from '../workbench/layout-store';
import { openFiles, useNavigationStore } from './view';

const project: WorkspaceEntry = {
  id: 'p1',
  parentId: null,
  name: 'ChangYo',
  kind: 'project',
  path: 'D:/code/ChangYo',
  updatedAt: '2026-10-09T00:00:00.000Z',
};

const workspace: WorkspaceState = { entries: [project], directory: 'D:/code' };

function seed(view: 'home' | 'workbench', projectId: string | null): void {
  useNavigationStore.setState({
    view,
    target: null,
    projectId,
    backStack: [],
    forwardStack: [],
  });
  localStorage.clear();
}

beforeEach(() => {
  useWorkspaceStore.setState({ workspace, loaded: true, error: null });
});

describe('导航历史', () => {
  it('离开项目工作台后，后退回到同一项目', () => {
    seed('workbench', 'p1');
    useNavigationStore.getState().navigate('home');
    expect(useNavigationStore.getState()).toMatchObject({ view: 'home', projectId: null });

    useNavigationStore.getState().goBack();
    expect(useNavigationStore.getState()).toMatchObject({ view: 'workbench', projectId: 'p1' });
    expect(localStorage.getItem('dela.workspace.project')).toBe('p1');
  });

  it('同视图切到通用池（资料）也记历史', () => {
    seed('workbench', 'p1');
    useNavigationStore.getState().openProject('');
    expect(useNavigationStore.getState()).toMatchObject({ view: 'workbench', projectId: null });

    useNavigationStore.getState().goBack();
    expect(useNavigationStore.getState()).toMatchObject({ view: 'workbench', projectId: 'p1' });
  });

  it('前进回到离开后的视图，项目随之恢复', () => {
    seed('workbench', 'p1');
    useNavigationStore.getState().navigate('home');
    useNavigationStore.getState().goBack();
    useNavigationStore.getState().goForward();
    expect(useNavigationStore.getState()).toMatchObject({ view: 'home', projectId: null });
  });

  it('后退回到模块页面时带回离开时的跳转参数', () => {
    seed('home', null);
    useNavigationStore.getState().navigate({ page: 'todo', todoId: 't1' });
    useNavigationStore.getState().navigate('home');
    useNavigationStore.getState().goBack();
    expect(useNavigationStore.getState()).toMatchObject({
      view: 'todo',
      target: { page: 'todo', todoId: 't1' },
    });
  });

  it('当前项目已删除时换池不记历史', () => {
    seed('workbench', 'p1');
    useWorkspaceStore.setState({ workspace: { ...workspace, entries: [] }, loaded: true });
    useNavigationStore.getState().openProject('');
    expect(useNavigationStore.getState().backStack).toEqual([]);
    expect(useNavigationStore.getState().projectId).toBeNull();
  });

  it('切换设置分区后一次后退回原项目，前进回到最后查看的分区', () => {
    seed('workbench', 'p1');
    useNavigationStore.getState().navigate('settings');
    expect(useNavigationStore.getState()).toMatchObject({
      view: 'settings',
      target: { page: 'settings', section: 'general' },
    });
    useNavigationStore.getState().navigate({ page: 'settings', section: 'appearance' });
    useNavigationStore.getState().goBack();
    expect(useNavigationStore.getState()).toMatchObject({ view: 'workbench', projectId: 'p1' });
    useNavigationStore.getState().goForward();
    expect(useNavigationStore.getState()).toMatchObject({
      view: 'settings',
      target: { page: 'settings', section: 'appearance' },
    });
  });

  it('直接跳到指定设置分区，后退时恢复原页面参数', () => {
    seed('home', null);
    useNavigationStore.getState().navigate({ page: 'todo', todoId: 't1' });
    useNavigationStore.getState().navigate({ page: 'settings', section: 'providers' });
    expect(useNavigationStore.getState()).toMatchObject({
      view: 'settings',
      target: { page: 'settings', section: 'providers' },
    });
    useNavigationStore.getState().goBack();
    expect(useNavigationStore.getState()).toMatchObject({
      view: 'todo',
      target: { page: 'todo', todoId: 't1' },
    });
  });
});

describe('从系统打开文件和项目', () => {
  beforeEach(() => {
    seed('home', null);
    vi.stubGlobal('dela', {});
    const entries: WorkspaceEntry[] = [];
    const empty = { entries: [], directory: workspace.directory };
    useWorkspaceStore.setState({ workspace: empty, overview: empty });
    useWorkbenchLayout.setState({
      ...createDefaultLayout(),
      projectId: null,
      ready: false,
      pendingReveal: null,
    });
    vi.spyOn(workspaceClient, 'inspectEntry').mockImplementation(
      async (path) =>
        entries.find((entry) => entry.path === path) ?? {
          ...project,
          id: path,
          path,
          name: path.split('/').at(-1)!,
          kind: path.endsWith('.md') ? 'file' : 'folder',
        },
    );
    vi.spyOn(workspaceClient, 'importProjectFolder').mockImplementation(async (path) => {
      const entry = { ...project, id: `p${entries.length + 1}`, path };
      entries.push(entry);
      return entry;
    });
    vi.spyOn(workspaceClient, 'state').mockImplementation(async () => ({
      entries: [...entries],
      directory: workspace.directory,
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('新文件夹登记为项目，同批文件在新项目下开标签', async () => {
    await openFiles(['D:/code/proj', 'D:/code/proj/a.md']);

    expect(workspaceClient.importProjectFolder).toHaveBeenCalledWith('D:/code/proj');
    expect(useWorkspaceStore.getState().workspace.entries).toMatchObject([{ id: 'p1' }]);
    expect(useNavigationStore.getState()).toMatchObject({ view: 'workbench', projectId: 'p1' });
    expect(useWorkbenchLayout.getState().pendingReveal).toEqual({
      tabs: ['document:D:/code/proj/a.md'],
      projectId: 'p1',
      keep: true,
    });
  });

  it('再次打开已登记的文件夹时切回原项目，同批文件在该项目打开', async () => {
    await openFiles(['D:/code/A']);
    await openFiles(['D:/code/B']);
    expect(useNavigationStore.getState().projectId).toBe('p2');

    await openFiles(['D:/code/A', 'D:/code/A/note.md']);

    expect(workspaceClient.importProjectFolder).toHaveBeenCalledTimes(2);
    expect(useNavigationStore.getState().projectId).toBe('p1');
    expect(useWorkbenchLayout.getState().pendingReveal).toMatchObject({
      tabs: ['document:D:/code/A/note.md'],
      projectId: 'p1',
    });
  });

  it('只打开文件时保留文件标签，不登记项目', async () => {
    await openFiles(['D:/code/a.md']);

    expect(workspaceClient.importProjectFolder).not.toHaveBeenCalled();
    expect(useNavigationStore.getState()).toMatchObject({ view: 'workbench', projectId: null });
    expect(useWorkbenchLayout.getState().pendingReveal).toEqual({
      tabs: ['document:D:/code/a.md'],
      projectId: null,
      keep: true,
    });
  });
});
