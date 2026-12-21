// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { WorkspaceEntry, WorkspaceState } from '../../../modules/workspace/contract';
import { useWorkspaceStore } from '../../../modules/workspace/view';
import { useNavigationStore } from './view';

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
    settingsOpen: false,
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
    useNavigationStore
      .getState()
      .navigate({ page: 'application', id: 'demo.notes', view: 'notes', params: { entry: 't1' } });
    useNavigationStore.getState().navigate('home');
    useNavigationStore.getState().goBack();
    expect(useNavigationStore.getState()).toMatchObject({
      view: 'application',
      target: { page: 'application', id: 'demo.notes', view: 'notes', params: { entry: 't1' } },
    });
  });

  it('当前项目已删除时换池不记历史', () => {
    seed('workbench', 'p1');
    useWorkspaceStore.setState({ workspace: { ...workspace, entries: [] }, loaded: true });
    useNavigationStore.getState().openProject('');
    expect(useNavigationStore.getState().backStack).toEqual([]);
    expect(useNavigationStore.getState().projectId).toBeNull();
  });

  it('打开和关闭设置保留当前页面、项目与前进后退历史', () => {
    seed('workbench', 'p1');
    useNavigationStore.getState().navigate('home');
    useNavigationStore.getState().goBack();
    const { backStack, forwardStack } = useNavigationStore.getState();
    useNavigationStore.getState().navigate('settings');
    expect(useNavigationStore.getState()).toMatchObject({
      view: 'workbench',
      projectId: 'p1',
      settingsOpen: true,
      backStack,
      forwardStack,
    });
    useNavigationStore.getState().closeSettings();
    expect(useNavigationStore.getState()).toMatchObject({
      view: 'workbench',
      projectId: 'p1',
      settingsOpen: false,
      backStack,
      forwardStack,
    });
  });

  it('设置深链接打开指定分区，从设置跳转业务页面后关闭弹窗', () => {
    seed('home', null);
    useNavigationStore.getState().navigate({ page: 'settings', section: 'appearance' });
    expect(useNavigationStore.getState()).toMatchObject({
      view: 'home',
      settingsOpen: true,
      settingsSection: 'appearance',
      backStack: [],
    });
    useNavigationStore.getState().navigate({ page: 'apps' });
    expect(useNavigationStore.getState()).toMatchObject({ view: 'apps', settingsOpen: false });
  });
});
