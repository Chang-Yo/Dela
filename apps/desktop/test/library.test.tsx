// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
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
  root,
} from '../src/renderer/workbench/test/explorer-fixture';
import type { WorkspaceEntry } from '../src/modules/workspace/contract';
import { useWorkspaceStore } from '../src/modules/workspace/view';
import { workspaceRootId, useTreeState } from '../src/renderer/navigation/store';
import { EntryDialogs } from '../src/renderer/workspace/entry-dialogs';

it('shows the personal root by default and reopens it for a new library file', async () => {
  await render(null);
  expect(treeRow(localProject.name)).toBeTruthy();
  await act(async () =>
    collapseButton()!.dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  // 关闭时先禁用交互，收起动画结束后才移除树节点。
  await vi.waitFor(() => expect(treeRow(localProject.name)).toBeUndefined());

  await act(async () => useTreeState.getState().select(localProject.id));
  await act(async () => blank().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  expect(useTreeState.getState().pendingCreate).toEqual({ kind: 'file', parentId: null });
  expect(nameInput()).toBeTruthy();
  expect(document.activeElement).toBe(nameInput());
});

it('hides remote and external projects from the library tree', async () => {
  const externalProject: WorkspaceEntry = {
    ...localProject,
    id: 'p-external',
    name: '外部项目',
    path: 'D:/code/外部项目',
  };
  const externalFolder: WorkspaceEntry = {
    ...localFolder,
    id: 'f-external',
    name: '外部资料',
    parentId: externalProject.id,
    path: 'D:/code/外部项目/外部资料',
  };
  useWorkspaceStore.setState({
    workspace: { ...workspace, entries: [...workspace.entries, externalProject, externalFolder] },
    loaded: true,
    error: null,
  });
  useTreeState.setState({ expanded: [workspaceRootId, externalProject.id] });
  await render(null);
  expect(treeRow('本地项目')).toBeTruthy();
  expect(treeRow('远端项目')).toBeUndefined();
  expect(treeRow('外部项目')).toBeUndefined();
  expect(treeRow('外部资料')).toBeUndefined();
});

describe('从资料库导出到项目', () => {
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
  const create = vi.fn(async (input) => ({ ...entry('created', input.kind), ...input }));
  const exportToProject = vi.fn(async () => entry('copied.pdf', 'file'));
  const state = vi.fn(async () => workspace);

  beforeEach(() => {
    vi.clearAllMocks();
    window.dela = desktop;
    Object.assign(api, { create, state, exportToProject });
    useWorkspaceStore.setState({ workspace, loaded: true, error: null });
  });
  async function renderLink(initialTarget?: string) {
    await act(async () =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <EntryDialogs
            request={{
              action: 'link',
              id: 'source:app:demo.catalog:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:file:123',
              initialTarget,
            }}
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
    await renderLink(initialTarget);
    expect(document.querySelector('[role="combobox"]')?.textContent).toBe(parentId);
    await submit();
    expect(exportToProject).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        parentId,
        id: 'demo.catalog',
        entry: 'file:123',
        key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      }),
    );
  });

  it.each([undefined, '普通文件夹', 'missing', '远程项目'])(
    'requires a project choice for initial target %s',
    async (initialTarget) => {
      await renderLink(initialTarget);
      expect(document.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(
        true,
      );
      await submit();
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('clears an unavailable project target instead of silently using the workspace root', async () => {
    await renderLink('课程项目');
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
});
