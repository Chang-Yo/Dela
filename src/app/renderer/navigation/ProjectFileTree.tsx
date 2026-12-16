// 两端共用文件菜单与拖拽入口，远端附加传输动作。
import {
  Cloud,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Files,
  Scissors,
  Download,
  Ellipsis,
  ExternalLink,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  FolderKanban,
  Pencil,
  Trash2,
  FolderInput,
  FileInput,
  PanelRightOpen,
  SquareArrowOutUpRight,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebounce } from 'use-debounce';
import { type WorkspaceEntry, hiddenWorkspaceNames } from '../../../modules/workspace/contract';
import {
  Explorer,
  type ExplorerItem,
  type ExplorerCommand,
  type ExplorerPending,
  useWorkspaceStore,
} from '../../../modules/workspace/view';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  useAfterMenuClose,
} from '../../../ui/dropdown-menu';
import { pasteEntries, type EntryAction } from '../workspace/entry-actions';
import { useEntryDialog } from '../workspace/entry-dialog-store';
import { useTreeState } from './store';
import { openFiles } from './view';
import { libraryEntriesOf } from '../workspace/library-entries';
import { remoteAccent } from '../../../modules/remotes/view';
import { remoteTitle, useRemoteTree } from './remote-tree';
import { parseRemoteNodeId, remoteNodeId } from '../../../modules/remotes/contract';
import { showToast } from '../../../ui/toast';
import { onWorkspaceEvent, workspaceClient } from '../../../modules/workspace/view';
import { ErrorText } from '../../../ui/error-text';
import { Spinner } from '../../../ui/spinner';
import { Button } from '../../../ui/button';
import { errorMessage } from '../../../core/protocol/contract';
import { projectMenus } from '../../views';

export type { EntryAction };
export type RemoteEntryAction = 'download' | 'open';

/** 热通道列一层只要几十毫秒，立刻画转圈会每次都闪；冷启动（约 3 秒）才越过它。 */
const CONNECT_HINT_DELAY_MS = 200;
const emptyExcludedIds: string[] = [];

function ConnectingHint() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), CONNECT_HINT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);
  if (!slow) return null;
  return (
    <p className="flex items-center gap-2 px-3 py-3 text-xs text-ink-3" role="status">
      <Spinner size="sm" />
      正在连接远端…
    </p>
  );
}

export function ProjectFileTree({
  entries: baseEntries,
  rootId,
  selected,
  expanded,
  onExpand,
  onSelect,
  onAction: onEntryAction,
  onDragItems,
  sortBy = 'name',
  dropTarget,
  onOpenToSide,
  onOpenProject,
  onRemoteAction,
  libraryRoot,
  query,
  excludeIds = emptyExcludedIds,
  pending,
  onActivate,
}: {
  entries: WorkspaceEntry[];
  rootId: string | null;
  selected: string | null;
  expanded: string[];
  onExpand: (id: string, open: boolean) => void;
  onSelect: (id: string) => void;
  onAction: (action: EntryAction, id: string | null) => void;
  onDragItems?: (ids: string[]) => void;
  sortBy?: 'name' | 'type' | 'modifiedAt' | 'size';
  dropTarget?: string | null;
  onOpenToSide?: (id: string) => void;
  onOpenProject?: (id: string) => void;
  onRemoteAction?: (action: RemoteEntryAction, id: string) => void;
  libraryRoot?: string;
  query: string;
  excludeIds?: string[];
  pending?: ExplorerPending | null;
  onActivate?: (id: string) => void;
}) {
  // 名称输入框空名失焦即取消，必须等菜单的焦点回收结束再建行。
  const afterMenuClose = useAfterMenuClose();
  const queryClient = useQueryClient();
  const [localError, setLocalError] = useState<string | null>(null);
  const trimmedQuery = query.trim();
  const [term] = useDebounce(trimmedQuery, 250);
  const remoteProject = baseEntries.find((entry) => entry.id === rootId && entry.remoteId);
  const remoteSearch = useQuery({
    queryKey: ['workspace', 'search-remote', rootId, term],
    queryFn: () => workspaceClient.searchRemote({ projectId: rootId!, query: term }),
    enabled: Boolean(remoteProject && term && window.dela),
  });
  const search = useQuery({
    queryKey: ['workspace', 'search-local', rootId, term],
    queryFn: ({ signal }) => {
      signal.addEventListener(
        'abort',
        () => void workspaceClient.searchLocal({ rootId, query: '' }).catch(() => {}),
      );
      return workspaceClient.searchLocal({ rootId, query: term });
    },
    enabled: !remoteProject && Boolean(term) && Boolean(window.dela),
  });
  const searching = trimmedQuery !== '';
  useEffect(() => {
    if (!searching) return;
    return onWorkspaceEvent(
      'changed',
      () => void queryClient.invalidateQueries({ queryKey: ['workspace', 'search-local', rootId] }),
    );
  }, [searching, rootId, queryClient]);
  const searchEntries = search.data && term === trimmedQuery ? search.data : [];
  const merged = searchEntries.length
    ? [...new Map([...baseEntries, ...searchEntries].map((item) => [item.id, item])).values()]
    : baseEntries;
  const entries = libraryRoot ? libraryEntriesOf(merged, libraryRoot) : merged;
  const ids = new Set(expanded);
  if (rootId) ids.add(rootId);
  const byId = new Map(entries.map((item) => [item.id, item]));
  const belongs = (id: string) => {
    const seen = new Set<string>();
    let current: string | null | undefined = id;
    while (current !== undefined && !seen.has(current ?? '')) {
      if (current === rootId) return true;
      if (current === null) return false;
      seen.add(current);
      current = byId.get(current)?.parentId;
      if (current && current !== rootId && !ids.has(current)) return false;
    }
    return false;
  };
  const directoryIds = entries
    .filter(
      (item) =>
        ids.has(item.id) &&
        belongs(item.id) &&
        !item.remoteId &&
        (item.kind === 'folder' || item.kind === 'project'),
    )
    .map((item) => item.id);
  const directoriesKey = directoryIds.sort().join('\0');
  const owner = useId();
  useEffect(() => {
    void useWorkspaceStore
      .getState()
      .holdDirectories(owner, directoryIds)
      .catch((error) => setLocalError(errorMessage(error)));
  }, [directoriesKey]);
  useEffect(() => () => void useWorkspaceStore.getState().holdDirectories(owner, []), []);
  const excluded = new Set(excludeIds);
  const children = new Map<string | null, WorkspaceEntry[]>();
  for (const entry of entries) {
    const group = children.get(entry.parentId) ?? [];
    group.push(entry);
    children.set(entry.parentId, group);
  }
  const included = new Set<string>();
  const queue = [rootId];
  while (queue.length) {
    for (const entry of children.get(queue.pop()!) ?? []) {
      if (excluded.has(entry.id) || included.has(entry.id) || hiddenWorkspaceNames.has(entry.name))
        continue;
      included.add(entry.id);
      queue.push(entry.id);
    }
  }
  const visible = entries.filter((entry) => included.has(entry.id));
  const runFileCommand = (title: string, command: () => Promise<void> | undefined) => {
    void Promise.resolve(command()).catch((cause: unknown) =>
      showToast({ variant: 'error', title, description: errorMessage(cause) }),
    );
  };
  // 打开的项目工作台里项目行本身不在 visible（只有它的子条目在），远程根要单独带上。
  const remote = useRemoteTree(
    entries.filter((e) => included.has(e.id) || e.id === rootId),
    expanded,
    rootId,
  );
  const paths =
    sortBy === 'size' || sortBy === 'modifiedAt'
      ? visible.flatMap((entry) => (entry.path && !entry.remoteId ? [entry.path] : []))
      : [];
  const stats = useQuery({
    queryKey: ['workspace', 'file-stats', paths],
    queryFn: () => workspaceClient.localFileStats(paths),
    enabled: Boolean(paths.length && window.dela),
    refetchOnWindowFocus: true,
    gcTime: 0,
  });
  const nodes: ExplorerItem[] = visible.map((e) => {
    const accent = e.remoteId && e.kind !== 'folder' ? remoteAccent(e.remoteId, 'text') : undefined;
    return {
      id: e.id,
      ...(e.path && stats.data?.[e.path]),
      parentId: e.parentId === rootId ? null : e.parentId,
      name: e.name,
      project: e.kind === 'project',
      container: e.kind === 'folder' || e.kind === 'project',
      icon: e.remoteId ? Cloud : undefined,
      title:
        e.remoteId && e.path ? remoteTitle(remote.destinations[e.remoteId], e.path) : undefined,
      readOnly: false,
      gitIgnored: e.gitIgnored,
      accent,
    };
  });
  const remoteMatches = new Set<string>();
  const searchNodes = new Map<string, ExplorerItem>();
  if (remoteProject?.path && term === trimmedQuery) {
    const base = remoteProject.path.replace(/\/+$/, '');
    for (const file of remoteSearch.data?.files ?? []) {
      const parts = file.split('/');
      let parentId: string | null = null;
      for (let index = 0; index < parts.length; index += 1) {
        const path = `${base}/${parts.slice(0, index + 1).join('/')}`;
        const id = remoteNodeId(remoteProject.id, path);
        const directory = index < parts.length - 1;
        searchNodes.set(id, {
          id,
          parentId,
          name: parts[index]!,
          container: directory,
          readOnly: false,
          accent: directory ? undefined : remoteAccent(remoteProject.remoteId, 'text'),
          title: remoteTitle(remote.destinations[remoteProject.remoteId!], path),
        });
        if (!directory) remoteMatches.add(id);
        parentId = id;
      }
    }
  }
  const remoteItems = [
    ...new Map([...remote.items, ...searchNodes.values()].map((item) => [item.id, item])).values(),
  ];
  const all = [...nodes, ...remoteItems];
  let filtered = all;
  let open = expanded;
  if (query.trim()) {
    const parents = new Map(all.map((node) => [node.id, node.parentId]));
    const keep = new Set(
      all
        .filter(
          (n) =>
            remoteMatches.has(n.id) ||
            n.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
        )
        .map((n) => n.id),
    );
    for (const id of keep) {
      let parent = parents.get(id);
      while (parent && !keep.has(parent)) {
        keep.add(parent);
        parent = parents.get(parent);
      }
    }
    filtered = all.filter((n) => keep.has(n.id));
    open = [...keep];
  }
  const remoteProjects = new Set(
    entries.filter((entry) => entry.kind === 'project' && entry.remoteId).map((entry) => entry.id),
  );
  const directories = new Set(filtered.filter((item) => item.container).map((item) => item.id));
  const remoteIds = new Set(remoteItems.map((item) => item.id));
  const rememberResult = (id: string) => {
    const result = byId.get(id);
    if (!result || baseEntries.some((item) => item.id === id)) return;
    const chain: WorkspaceEntry[] = [];
    let current: WorkspaceEntry | undefined = result;
    while (current && !chain.some((item) => item.id === current!.id)) {
      chain.push(current);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    useWorkspaceStore.getState().rememberEntries(chain.reverse());
  };
  const onAction = (action: EntryAction, id: string | null) => {
    if (id) rememberResult(id);
    onEntryAction(action, id);
  };
  const selectNode = (id: string) => {
    if (remoteIds.has(id) && directories.has(id)) {
      onExpand(id, !expanded.includes(id));
      return;
    }
    rememberResult(id);
    onSelect(id);
  };
  const clipboard = useTreeState((s) => s.clipboard);
  const mac = window.dela?.platform === 'darwin';
  const mod = mac ? '⌘' : 'Ctrl+';
  const shiftAlt = mac ? '⇧⌥' : 'Shift+Alt+';
  const shortcut = (keys: string) => (
    <DropdownMenuShortcut className="pl-2 tracking-normal">{keys}</DropdownMenuShortcut>
  );
  const command = (action: ExplorerCommand | 'move', item: ExplorerItem, ids: string[]) => {
    if (action === 'copyPath' || action === 'copyRelativePath')
      return copyPaths(ids, action === 'copyRelativePath');
    if (action === 'reveal') {
      if (!remoteIds.has(item.id) && !remoteProjects.has(item.id))
        runFileCommand('定位失败', () => workspaceClient.openLocal(item.id));
      return;
    }
    if (action === 'escape') return useTreeState.setState({ clipboard: null });
    if (action === 'paste')
      return pasteEntries(item.container ? item.id : (item.parentId ?? rootId));
    if (action === 'copy' || action === 'cut')
      return useTreeState.setState({ clipboard: { ids, cut: action === 'cut' } });
    if (action === 'open') {
      void openFiles(ids.filter((id) => !directories.has(id)));
      return;
    }
    if (ids.length > 1 && action !== 'rename') {
      useEntryDialog.getState().open({ action, id: ids[0]!, ids });
    } else onAction(action, action === 'rename' ? item.id : ids[0]!);
  };
  const copyPaths = (ids: string[], relative: boolean) => {
    const base = ((rootId ? byId.get(rootId)?.path : libraryRoot) ?? '').replace(/[\\/]+$/, '');
    const paths = ids.map((id) => {
      const path = parseRemoteNodeId(id)?.path ?? byId.get(id)?.path ?? id;
      return relative ? path.slice(base.length + 1) : path;
    });
    runFileCommand('复制路径失败', () => navigator.clipboard.writeText(paths.join('\n')));
  };
  const menuTrigger = (name: string) => (
    <DropdownMenuTrigger asChild>
      <Button
        variant="ghost"
        size="icon-xs"
        className="border-2 border-transparent bg-clip-padding focus-visible:-outline-offset-2"
        aria-label={`${name} 的操作`}
      >
        <Ellipsis className="size-3" />
      </Button>
    </DropdownMenuTrigger>
  );
  const openToSideItem = (id: string) => (
    <DropdownMenuItem
      onSelect={() => {
        rememberResult(id);
        onOpenToSide?.(id);
      }}
    >
      <PanelRightOpen />
      在侧边打开{shortcut(mod + 'Enter')}
    </DropdownMenuItem>
  );
  const createItems = (id: string) => (
    <>
      <DropdownMenuItem onSelect={() => afterMenuClose.defer(() => onAction('folder', id))}>
        <FolderPlus />
        新建文件夹
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => afterMenuClose.defer(() => onAction('note', id))}>
        <FilePlus2 />
        新建文件
      </DropdownMenuItem>
    </>
  );
  return (
    <>
      {(localError ?? (search.error ? errorMessage(search.error) : null)) && (
        <ErrorText className="px-3 py-2">{localError ?? errorMessage(search.error)}</ErrorText>
      )}
      {searching && remoteSearch.error && (
        <ErrorText className="px-3 py-2">{errorMessage(remoteSearch.error)}</ErrorText>
      )}
      {searching && (search.isFetching || remoteSearch.isFetching) && (
        <p role="status" className="px-3 py-2 text-xs text-ink-3">
          正在搜索…
        </p>
      )}
      {searching && term === trimmedQuery && remoteSearch.data?.truncated && (
        <p role="status" className="px-3 py-2 text-xs text-ink-3">
          仅显示前 200 个匹配文件，请缩小搜索范围。
        </p>
      )}
      {remote.degraded && (
        <p className="flex items-start gap-1.5 px-3 py-2 text-xs [overflow-wrap:anywhere] text-ink-3">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{remote.degraded}</span>
        </p>
      )}
      {remote.status && (
        <p className="px-3 py-2 text-xs [overflow-wrap:anywhere] text-ink-3" role="status">
          {remote.status}
        </p>
      )}
      {remote.connecting && <ConnectingHint />}
      <Explorer
        key={trimmedQuery}
        label="我的内容"
        filtering={searching}
        items={filtered}
        selected={selected}
        expanded={open}
        onExpand={onExpand}
        onSelect={selectNode}
        onCommand={command}
        cut={clipboard?.cut ? clipboard.ids : undefined}
        dropTarget={dropTarget}
        onDragItems={onDragItems}
        onOpenToSide={
          onOpenToSide
            ? (id) => {
                rememberResult(id);
                onOpenToSide(id);
              }
            : undefined
        }
        sortItems={sortBy}
        onActivate={
          onActivate
            ? (id) => {
                rememberResult(id);
                onActivate(id);
              }
            : undefined
        }
        pending={
          pending && { ...pending, parentId: pending.parentId === rootId ? null : pending.parentId }
        }
        actions={(item, ids, targets) => (
          <DropdownMenu>
            {menuTrigger(item.name)}
            <DropdownMenuContent
              align="start"
              className="*:data-[slot=dropdown-menu-item]:h-7 *:data-[slot=dropdown-menu-item]:gap-1.5 *:data-[slot=dropdown-menu-separator]:my-0.5"
              onCloseAutoFocus={afterMenuClose.onCloseAutoFocus}
            >
              {ids.length > 1 ? (
                ids.some((id) => !directories.has(id)) && (
                  <>
                    <DropdownMenuItem onSelect={() => command('open', item, ids)}>
                      <Files />
                      打开选中的文件{shortcut('Enter')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )
              ) : (
                <>
                  {onOpenToSide && !item.container && openToSideItem(item.id)}
                  {item.project && !remoteProjects.has(item.id) && projectMenus.length > 0 && (
                    <>
                      {projectMenus.map((Menu, index) => (
                        <Menu key={index} projectId={item.id} />
                      ))}
                      <DropdownMenuSeparator />
                    </>
                  )}
                  {item.project && onOpenProject && (
                    <DropdownMenuItem onSelect={() => onOpenProject(item.id)}>
                      <SquareArrowOutUpRight />
                      打开项目
                    </DropdownMenuItem>
                  )}
                  {item.container && (!item.readOnly || item.project) && (
                    <>
                      {createItems(item.id)}
                      <DropdownMenuItem onSelect={() => onAction('import', item.id)}>
                        <FileInput />
                        {remoteIds.has(item.id) ? '上传本地文件' : '导入本地文件'}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => onAction('importFolder', item.id)}>
                        <FolderInput />
                        {remoteIds.has(item.id) ? '上传本地文件夹' : '导入本地文件夹'}
                      </DropdownMenuItem>
                    </>
                  )}
                  {item.container && !item.project && !remoteIds.has(item.id) && (
                    <DropdownMenuItem onSelect={() => onAction('promote', item.id)}>
                      <FolderKanban />
                      作为项目开展
                    </DropdownMenuItem>
                  )}
                  {!remoteIds.has(item.id) && !remoteProjects.has(item.id) && (
                    <>
                      {!item.container && (
                        <DropdownMenuItem
                          onSelect={() =>
                            runFileCommand('打开失败', () => workspaceClient.openFile(item.id))
                          }
                        >
                          <ExternalLink />
                          用系统默认程序打开
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onSelect={() => command('reveal', item, ids)}>
                        <FolderOpen />
                        {item.container ? '打开所在目录' : '在文件夹中显示'}
                        {shortcut(shiftAlt + 'R')}
                      </DropdownMenuItem>
                    </>
                  )}
                  {remoteIds.has(item.id) && onRemoteAction && (
                    <>
                      <DropdownMenuItem onSelect={() => onRemoteAction('download', item.id)}>
                        <Download />
                        下载到本地
                      </DropdownMenuItem>
                      {!item.container && (
                        <DropdownMenuItem onSelect={() => onRemoteAction('open', item.id)}>
                          <ExternalLink />
                          用系统默认程序打开
                        </DropdownMenuItem>
                      )}
                    </>
                  )}
                </>
              )}
              {ids.length === 1 && <DropdownMenuSeparator />}
              {!item.project && (
                <>
                  <DropdownMenuItem onSelect={() => command('cut', item, targets)}>
                    <Scissors />
                    剪切{ids.length > 1 && ` ${targets.length} 项`}
                    {shortcut(mod + 'X')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => command('copy', item, targets)}>
                    <Copy />
                    复制{ids.length > 1 && ` ${targets.length} 项`}
                    {shortcut(mod + 'C')}
                  </DropdownMenuItem>
                </>
              )}
              {ids.length === 1 && (
                <DropdownMenuItem
                  disabled={!clipboard}
                  onSelect={() => command('paste', item, ids)}
                >
                  <ClipboardPaste />
                  粘贴{shortcut(mod + 'V')}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => copyPaths(ids, false)}>
                <CopyPlus />
                复制绝对路径{shortcut(shiftAlt + 'C')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => copyPaths(ids, true)}>
                <Files />
                复制相对路径{shortcut(mod + shiftAlt + 'C')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {ids.length === 1 && (
                <DropdownMenuItem
                  onSelect={() => afterMenuClose.defer(() => onAction('rename', item.id))}
                >
                  <Pencil />
                  重命名…{shortcut('F2')}
                </DropdownMenuItem>
              )}
              {!item.readOnly && !remoteProjects.has(item.id) && (
                <DropdownMenuItem
                  onSelect={() => afterMenuClose.defer(() => command('move', item, targets))}
                >
                  <FolderInput />
                  移动到…
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => afterMenuClose.defer(() => command('remove', item, targets))}
              >
                <Trash2 />
                {remoteIds.has(item.id) ? '永久删除' : item.project ? '移除' : '移至回收站'}
                {ids.length > 1 && ` ${targets.length} 项`}…
                {!item.project && shortcut(mac ? '⌘⌫' : 'Del')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      />
    </>
  );
}
