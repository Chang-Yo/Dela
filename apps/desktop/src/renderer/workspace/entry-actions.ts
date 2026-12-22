// 条目动作：升级为项目、导入、拖放移动。
// 经工作区契约写事实，并把路径变更同步到草稿、标签与文件树；UI 后续由接线方经回调决定。
import type { QueryClient } from '@tanstack/react-query';
import { type WorkspaceEntry, relocateWorkspacePath } from '../../modules/workspace/contract';
import { library } from '../../bootstrap/views';
import { useDocumentDrafts } from '../../modules/document/view';
import { useWorkbenchLayout } from '../workbench/layout-store';
import { useTreeState, workspaceRootId } from '../navigation/store';
import { localPathsOf, workspaceClient, useWorkspaceStore } from '../../modules/workspace/view';
import { showToast } from '@dela-internal/components/toaster';
import { errorMessage } from '@dela-agent/platform/contract';
import { parseRemoteNodeId } from '../../modules/remotes/contract';
import { walkGroups } from '@dela-agent/workbench/layout-schema';

async function saveBeforeChange(id: string) {
  const item = useWorkspaceStore.getState().workspace.entries.find((entry) => entry.id === id);
  const from = parseRemoteNodeId(id) ? id : (item?.path ?? id);
  for (const key of Object.keys(useDocumentDrafts.getState().drafts))
    if (key === from || relocateWorkspacePath(key, from, '') !== key)
      if (!(await useDocumentDrafts.getState().save(key)))
        throw new Error('文件尚未保存成功，请先保存后再操作');
  return from;
}

export async function updateEntry(
  id: string,
  input: { name?: string; parentId?: string | null; kind?: 'folder' | 'project' },
) {
  await saveBeforeChange(id);
  const result = await workspaceClient.update({ id, patch: input });
  if (result?.fromPath && result.toPath) {
    useDocumentDrafts.getState().relocatePaths(result.fromPath, result.toPath);
    useWorkbenchLayout.getState().relocatePaths(result.fromPath, result.toPath);
    const remap = (path: string) => relocateWorkspacePath(path, result.fromPath!, result.toPath!);
    const tree = useTreeState.getState();
    useTreeState.setState({
      clipboard: tree.clipboard && { ...tree.clipboard, ids: tree.clipboard.ids.map(remap) },
      selected: tree.selected ? remap(tree.selected) : null,
      expanded: tree.expanded.map(remap),
    });
  }
  return result;
}

export type EntryAction =
  | 'folder'
  | 'project'
  | 'note'
  | 'rename'
  | 'move'
  | 'remove'
  | 'promote'
  | 'import'
  | 'importFolder';

export const runEntryWork = async (work: () => Promise<void>) => {
  try {
    await work();
  } catch (error) {
    showToast({ variant: 'error', title: '条目操作失败', description: errorMessage(error) });
  }
};

export function isDescendant(entries: WorkspaceEntry[], id: string, ancestor: string): boolean {
  const path = entries.find((entry) => entry.id === id)?.path ?? id;
  const base = entries.find((entry) => entry.id === ancestor)?.path ?? ancestor;
  if (
    !parseRemoteNodeId(id) &&
    !parseRemoteNodeId(ancestor) &&
    path !== base &&
    relocateWorkspacePath(path, base, '') !== path
  )
    return true;
  const node = parseRemoteNodeId(id);
  const remoteParent = parseRemoteNodeId(ancestor);
  if (node && remoteParent)
    return (
      node.projectId === remoteParent.projectId && node.path.startsWith(`${remoteParent.path}/`)
    );
  let parent = entries.find((e) => e.id === id)?.parentId;
  while (parent) {
    if (parent === ancestor) return true;
    parent = entries.find((e) => e.id === parent)?.parentId;
  }
  return false;
}

export function canMoveEntry(
  entries: WorkspaceEntry[],
  id: string,
  target: string | null,
): boolean {
  if (
    id === target ||
    entries.some((entry) => entry.id === id && entry.kind === 'project' && entry.remoteId)
  )
    return false;
  const source = parseRemoteNodeId(id);
  const destination = target ? parseRemoteNodeId(target) : null;
  const targetEntry = entries.find((entry) => entry.id === target);
  if (source) {
    if (
      (destination?.projectId ?? (targetEntry?.remoteId ? targetEntry.id : null)) !==
      source.projectId
    )
      return false;
  } else if (destination || targetEntry?.remoteId) return false;
  return !target || !isDescendant(entries, target, id);
}

async function removeFileEntry(id: string) {
  const from = await saveBeforeChange(id);
  const affected = (key: string) => key === from || relocateWorkspacePath(key, from, '') !== key;
  const drafts = useDocumentDrafts.getState();
  await workspaceClient.remove(id);
  for (const key of [...new Set([...drafts.openKeys, ...Object.keys(drafts.drafts)])].filter(
    affected,
  ))
    await useDocumentDrafts.getState().close(key);
  const layout = useWorkbenchLayout.getState();
  for (const group of walkGroups(layout.root))
    for (const tab of group.tabs) {
      const key = tab.startsWith('document:') ? tab.slice('document:'.length) : null;
      if (key && affected(key)) layout.closeTab(tab, group.id);
    }
  useTreeState.setState((state) => ({
    clipboard: state.clipboard?.ids.some(affected) ? null : state.clipboard,
    expanded: state.expanded.filter((key) => !affected(key)),
    selected: state.selected && affected(state.selected) ? null : state.selected,
  }));
}

export async function changeEntries(
  ids: string[],
  action: 'copy' | 'move' | 'remove',
  parentId: string | null = null,
) {
  const entries = useWorkspaceStore.getState().workspace.entries;
  if (action !== 'remove' && !ids.every((id) => canMoveEntry(entries, id, parentId)))
    throw new Error('请选择同一台机器上的其他文件夹，跨本地与远端请使用上传或下载');
  let done = 0;
  try {
    for (const id of ids) {
      if (action === 'move') await updateEntry(id, { parentId });
      else if (action === 'copy') {
        await saveBeforeChange(id);
        await workspaceClient.copyEntry({ id, parentId });
      } else await removeFileEntry(id);
      done++;
    }
    if (action !== 'remove') useTreeState.getState().expand(parentId ?? workspaceRootId, true);
  } catch (cause) {
    if (!done) throw cause;
    throw new Error(`已完成 ${done}/${ids.length} 项，操作中止。${errorMessage(cause)}`);
  } finally {
    if (done) await useWorkspaceStore.getState().refresh();
  }
}

export function pasteEntries(target: string | null) {
  const { clipboard } = useTreeState.getState();
  if (!clipboard) return;
  void runEntryWork(async () => {
    await changeEntries(clipboard.ids, clipboard.cut ? 'move' : 'copy', target);
    if (clipboard.cut) useTreeState.setState({ clipboard: null });
  });
}

export function importDroppedFiles(
  files: File[],
  targetId: string | null,
  rootId: string | null,
  onMoved?: (targetId: string | null) => void,
) {
  void runEntryWork(async () => {
    const paths = localPathsOf(files);
    if (paths.length)
      await workspaceClient.importDroppedFiles({ parentId: targetId ?? rootId, paths });
    await useWorkspaceStore.getState().refresh();
    onMoved?.(targetId);
  });
}

export function importFromDialog(parentId: string | null, kind: 'file' | 'folder') {
  void runEntryWork(async () => {
    await workspaceClient.importFiles({ parentId, kind });
    await useWorkspaceStore.getState().refresh();
  });
}

export function promoteEntry(id: string, onOpenProject: (id: string) => void) {
  void runEntryWork(async () => {
    const result = await updateEntry(id, { kind: 'project' });
    await useWorkspaceStore.getState().refresh();
    onOpenProject(result.id);
  });
}

export function prefillNoteText(
  activeKey: string | null,
  text: string,
  client: QueryClient,
): string {
  const sourceId = activeKey?.startsWith('source:') ? activeKey.slice(7) : null;
  const name = sourceId ? library?.title(sourceId, client) : undefined;
  const originalUrl = activeKey
    ? useDocumentDrafts.getState().drafts[activeKey]?.content.url
    : undefined;
  const header = name ? `来源：${originalUrl ? `[${name}](${originalUrl})` : name}\n\n` : '';
  return text || header;
}
