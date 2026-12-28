// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';

async function loadPreferences() {
  vi.resetModules();
  return (await import('./preferences')).usePreferences;
}

beforeEach(() => localStorage.clear());

it('旧键的值并入新 store，之后旧键被删', async () => {
  localStorage.setItem('dela.shell.sidebar-collapsed', 'true');
  localStorage.setItem('dela.project.open-target', 'explorer');
  localStorage.setItem('dela.mail.folders-collapsed', 'false');
  localStorage.setItem('dela.todo.show-completed', 'false');
  localStorage.setItem('dela.classroom.sidebarWidth', '280');
  localStorage.setItem('dela.classroom.sidebarCollapsed', '1');
  localStorage.setItem('dela.workspace.sidebarWidth', '220');
  localStorage.setItem('dela.workspace.collapsed', 'true');
  localStorage.setItem('dela.nav-entries', '{"state":{"hidden":["mail"]},"version":0}');
  localStorage.setItem('dela.project-nav', '{"state":{"projects":{"p1":{"pinned":true}}}}');
  localStorage.setItem('dela.remote.lastDirectory', '{"gpu-box":"/home/me"}');

  const state = (await loadPreferences()).getState();

  expect(state).toMatchObject({
    shellSidebarCollapsed: true,
    projectOpenTarget: 'explorer',
    workspaceSidebarWidth: 220,
    workspaceSidebarCollapsed: true,
    hiddenNavEntries: ['mail'],
    projectNav: { p1: { pinned: true } },
    remoteLastDirectory: { 'gpu-box': '/home/me' },
  });
  expect(Object.keys(localStorage)).toEqual(['dela.preferences']);
});

it('旧值不合法时取默认值', async () => {
  localStorage.setItem('dela.workspace.sidebarWidth', 'abc');
  localStorage.setItem('dela.nav-entries', 'not json');
  localStorage.setItem('dela.remote.lastDirectory', '[1]');

  expect((await loadPreferences()).getState()).toMatchObject({
    workspaceSidebarWidth: 300,
    hiddenNavEntries: [],
    remoteLastDirectory: {},
  });
});

it('新键已存在时不再读旧键', async () => {
  localStorage.setItem('dela.preferences', '{"state":{"shellSidebarCollapsed":false},"version":1}');
  localStorage.setItem('dela.shell.sidebar-collapsed', 'true');

  const state = (await loadPreferences()).getState();

  expect(state.shellSidebarCollapsed).toBe(false);
  expect(localStorage.getItem('dela.shell.sidebar-collapsed')).toBe('true');
});

it('空分组重启后保留，重命名和移除同步更新组内项目并保留置顶', async () => {
  const preferences = (await loadPreferences()).getState();
  preferences.createProjectSection('课程');
  preferences.createProjectSection('社团', 'p3');

  const restored = await loadPreferences();
  expect(restored.getState().projectSections).toEqual(['课程', '社团']);
  const { patchProjectNav, renameProjectSection } = restored.getState();
  patchProjectNav('p1', { section: '课程' });
  patchProjectNav('p2', { section: '课程', pinned: true });
  renameProjectSection('课程', '专业课');
  expect(restored.getState().projectSections).toEqual(['专业课', '社团']);
  expect(restored.getState().projectNav.p2).toEqual({ section: '专业课', pinned: true });

  renameProjectSection('专业课', '');
  expect((await loadPreferences()).getState()).toMatchObject({
    projectSections: ['社团'],
    projectNav: {
      p1: { section: '' },
      p2: { section: '', pinned: true },
      p3: { section: '社团' },
    },
  });
});
