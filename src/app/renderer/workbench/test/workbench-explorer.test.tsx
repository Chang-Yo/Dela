// @vitest-environment jsdom
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import type { WorkspaceEntry } from '../../../../modules/workspace/contract';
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
  container,
  remoteProject,
  newButton,
} from './explorer-fixture';
import { useWorkspaceStore } from '../../../../modules/workspace/view';
import { ancestorChainOf, useTreeState } from '../../navigation/store';
import { currentContainerOf } from '../WorkbenchExplorer';

it.each(['远端.md', 'www/ddd.md'])('creates remote %s through the inline input', async (name) => {
  const created: WorkspaceEntry = {
    ...remoteProject,
    id: `${remoteProject.id}:/home/u/proj/${name}`,
    parentId: name.includes('/') ? `${remoteProject.id}:/home/u/proj/www` : remoteProject.id,
    path: `/home/u/proj/${name}`,
    name: name.split('/').at(-1)!,
    kind: 'file',
  };
  const createRemote = vi.fn(async () => created);
  api.create = createRemote;
  api.state = async () => workspace;
  api.listDirectory = async () => [];
  window.dela = desktop;
  const { onAction, onCreated } = await render(remoteProject.id);
  expect(newButton()).toBeTruthy();
  expect(collapseButton()).toBeTruthy();

  await act(async () => blank().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  const input = nameInput()!;
  await act(async () => type(input, name));
  await act(async () => key(input, 'Enter'));
  expect(createRemote).toHaveBeenCalledWith({
    name,
    kind: 'file',
    parentId: remoteProject.id,
  });
  expect(onAction).not.toHaveBeenCalled();
  expect(onCreated).toHaveBeenCalledWith(created);
  expect(nameInput()).toBeNull();
});

/** 受控 input 要走原生 setter 才会触发 React 的 onChange。 */
function type(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const key = (input: HTMLInputElement, name: string) =>
  input.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));

it('creates files inline: double-click shows a name row, Enter submits, no dialog', async () => {
  const created: WorkspaceEntry = {
    ...localProject,
    id: 'D:/dela/workspace/本地项目/a/b.md',
    name: 'b.md',
    kind: 'file',
  };
  const create = vi.fn(async () => created);
  api.create = create;
  api.state = async () => workspace;
  window.dela = desktop;
  const { onAction, onCreated } = await render(localProject.id);
  expect(newButton()).toBeTruthy();

  await act(async () => blank().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  expect(onAction).not.toHaveBeenCalled();
  const input = nameInput()!;
  expect(document.activeElement).toBe(input);
  await act(async () => type(input, 'a/b.md'));
  await act(async () => key(input, 'Enter'));
  expect(create).toHaveBeenCalledWith({ name: 'a/b.md', parentId: localProject.id, kind: 'file' });
  expect(onCreated).toHaveBeenCalledWith(created);
  expect(nameInput()).toBeNull();
});

// #91：切到空项目后，上一个项目选中的文件夹不能再当新建目标。
it('falls back to the current project root when the selection belongs to another project', () => {
  useWorkspaceStore.setState({
    workspace: { ...workspace, entries: [...workspace.entries, localFolder] },
    loaded: true,
    error: null,
  });
  expect(currentContainerOf(localFolder.id, remoteProject.id)).toBe(remoteProject.id);
  expect(currentContainerOf(localFolder.id, localProject.id)).toBe(localFolder.id);
  expect(currentContainerOf(null, localProject.id)).toBe(localProject.id);
  expect(currentContainerOf(localProject.id, null)).toBe(localProject.id);
});

it('按可见顺序多选，已包含在文件夹中的子项不会被重复复制', async () => {
  const folder = { ...localFolder, id: localFolder.path! };
  const files = ['a.md', 'b.md', 'c.md', 'd.md'].map((name) => ({
    ...localFolder,
    name,
    kind: 'file' as const,
    id: localProject.path + '/' + name,
    path: localProject.path + '/' + name,
  }));
  const nested = {
    ...files[0]!,
    id: folder.id + '/child.md',
    name: 'child.md',
    parentId: folder.id,
  };
  useWorkspaceStore.setState({
    workspace: { ...workspace, entries: [localProject, folder, nested, ...files.toReversed()] },
  });
  useTreeState.setState({ expanded: [folder.id] });
  await render(localProject.id);
  const click = async (name: string, options: MouseEventInit) => {
    await act(async () => {
      treeRow(name)!.dispatchEvent(new MouseEvent('click', { bubbles: true, ...options }));
    });
  };
  const search = container.querySelector<HTMLButtonElement>(
    'button[aria-controls="workspace-explorer-search"]',
  )!;
  await act(async () => search.click());
  const filter = container.querySelector<HTMLInputElement>('header input')!;
  expect(document.activeElement).toBe(filter);
  await act(async () => type(filter, 'child'));
  await act(async () => {
    treeRow('child.md')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }),
    );
  });
  expect(treeRow('child.md')?.getAttribute('aria-selected')).toBe('true');
  expect(treeRow(folder.name)?.getAttribute('aria-selected')).toBe('false');
  await act(async () => key(filter, 'Escape'));
  expect(document.activeElement).toBe(search);
  await click('a.md', {});
  await click('c.md', { shiftKey: true });
  await click('child.md', { ctrlKey: true });
  await click(folder.name, { ctrlKey: true });
  await click('b.md', { ctrlKey: true });
  expect(treeRow('b.md')?.getAttribute('aria-selected')).toBe('false');
  const copy = vi.fn();
  api.copyEntry = copy;
  api.state = async () => workspace;
  window.dela = desktop;
  await act(async () => {
    treeRow('b.md')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }),
    );
  });
  await act(async () => {
    blank().dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true }));
  });
  expect(copy.mock.calls.map(([input]) => input)).toEqual(
    [folder, files[0]!, files[2]!].map(({ id }) => ({ id, parentId: localProject.id })),
  );
});

it('reveals all new remote ancestors before their directory listings have loaded', () => {
  const id = `${remoteProject.id}:/home/u/proj/www/deep/ddd.md`;
  const chain = ancestorChainOf(workspace.entries, id);
  expect(chain).toEqual([
    remoteProject.id,
    `${remoteProject.id}:/home/u/proj/www`,
    `${remoteProject.id}:/home/u/proj/www/deep`,
    id,
  ]);
  useTreeState.getState().reveal(chain);
  expect(useTreeState.getState().expanded).toEqual(expect.arrayContaining(chain));
  expect(useTreeState.getState().selected).toBe(id);
});

it('opens the remote subfolder and creates a folder from its row menu', async () => {
  const directory = '/home/u/proj/src';
  const created: WorkspaceEntry = {
    ...remoteProject,
    id: `${remoteProject.id}:${directory}/docs`,
    parentId: `${remoteProject.id}:${directory}`,
    path: `${directory}/docs`,
    name: 'docs',
    kind: 'folder',
  };
  api.listDirectory = async (id: string) =>
    id === remoteProject.id
      ? [{ path: directory, name: 'src', kind: 'folder', size: null, modifiedAt: null }]
      : [];
  const createRemote = vi.fn(async () => created);
  api.create = createRemote;
  api.state = async () => workspace;
  window.dela = desktop;
  const { onCreated } = await render(remoteProject.id);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    treeRow('src')!.dispatchEvent(
      new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }),
    );
  });
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (element) => element.textContent?.trim() === '新建文件夹',
  );
  expect(item).toBeTruthy();
  await act(async () => item!.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  const input = document.querySelector<HTMLInputElement>('[aria-label="新文件夹名称"]')!;
  await act(async () => type(input, created.name));
  await act(async () => key(input, 'Enter'));
  expect(createRemote).toHaveBeenCalledWith({
    name: created.name,
    kind: 'folder',
    parentId: `${remoteProject.id}:${directory}`,
  });
  expect(onCreated).toHaveBeenCalledWith(created);
});

it('moves a remote file with the same drag interaction and update entry as local files', async () => {
  const from = `${remoteProject.id}:/home/u/proj/note.md`;
  const directory = `${remoteProject.id}:/home/u/proj/docs`;
  const to = `${directory}/note.md`;
  const file: WorkspaceEntry = {
    ...remoteProject,
    id: from,
    parentId: remoteProject.id,
    name: 'note.md',
    path: '/home/u/proj/note.md',
    kind: 'file',
  };
  const folder: WorkspaceEntry = {
    ...remoteProject,
    id: directory,
    parentId: remoteProject.id,
    name: 'docs',
    path: '/home/u/proj/docs',
    kind: 'folder',
  };
  const children = new Map<string, WorkspaceEntry[]>([
    [remoteProject.id, [file, folder]],
    [directory, []],
  ]);
  api.listDirectory = async (id: string) => children.get(id) ?? [];
  const update = vi.fn(async () => {
    children.set(remoteProject.id, [folder]);
    children.set(directory, [
      { ...file, id: to, parentId: directory, path: '/home/u/proj/docs/note.md' },
    ]);
    return { id: to, fromPath: from, toPath: to };
  });
  api.update = update;
  api.state = async () => workspace;
  window.dela = desktop;
  await render(remoteProject.id);
  const values = new Map<string, string>();
  const dataTransfer = {
    types: [],
    setData: (type: string, value: string) => values.set(type, value),
    getData: (type: string) => values.get(type) ?? '',
  };
  const drag = (type: string, element: Element) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    element.dispatchEvent(event);
  };
  expect(treeRow('note.md')?.getAttribute('draggable')).toBe('true');
  await act(async () => drag('dragstart', treeRow('note.md')!));
  await act(async () => drag('drop', treeRow('docs')!));
  expect(update).toHaveBeenCalledExactlyOnceWith({ id: from, patch: { parentId: directory } });
  expect(treeRow('docs')?.getAttribute('aria-expanded')).toBe('true');
  expect(
    container.querySelector('[role="treeitem"][aria-label="note.md"][aria-level="2"]'),
  ).not.toBeNull();
});
