// 工作台目录侧栏的装配层：项目文件树 + 同步来的资料；树的展开/筛选/选中态在 navigation/store。
import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  ChevronsDownUp,
  ClipboardPaste,
  Cloud,
  Download,
  FilePlus2,
  FileInput,
  FolderInput,
  FolderPlus,
  HardDrive,
  Globe,
  Plus,
  ArrowDownUp,
  ArrowDownWideNarrow,
  Check,
} from 'lucide-react';
import type { WorkspaceEntry } from '../../../modules/workspace/contract';
import { parseRemoteNodeId, remoteNodeId } from '../../../modules/remotes/contract';
import { Button } from '../../../ui/button';
import { PanelHeader } from '../../../ui/panel-header';
import { CollapsibleChevron } from '../../../ui/collapsible';
import { SearchInput } from '../../../ui/search-input';
import { Resizable } from '../../../ui/resizable';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useAfterMenuClose,
} from '../../../ui/dropdown-menu';
import {
  ProjectFileTree,
  type EntryAction,
  type RemoteEntryAction,
} from '../navigation/ProjectFileTree';
import type { ExplorerPending } from '../../../modules/workspace/view';
import { useRemoteActivity } from '../navigation/remote-activity';
import { RemoteConnectionTip } from '../navigation/remote-connection-tip';
import { remoteDestination, useRemoteConnections } from '../navigation/remote-connections';
import { projectMenuIcons, projectMenus, sources } from '../../views';
import { ancestorChainOf, personalLibraryId, useTreeState } from '../navigation/store';
import { useNavigationStore as useAppNavigation } from '../navigation/view';
import {
  importDroppedFiles,
  importFromDialog,
  canMoveEntry,
  changeEntries,
  pasteEntries,
  promoteEntry,
  runEntryWork,
} from '../workspace/entry-actions';
import { usePreferenceWidth, usePreferences } from '../shell/preferences';
import { useMobileDrawer } from '../shell/mobile-drawer';
import { RemotePortsDialog } from '../workspace/remote-ports-dialog';
import { useExplorerState } from './explorer-state';
import { useViewportWidth } from '../../../ui/hooks/use-viewport-width';
import { cn } from '../../../ui/lib/cn';
import { overlayFade } from '../../../ui/lib/motion';
import { workspaceClient, useWorkspaceStore } from '../../../modules/workspace/view';
import { errorMessage } from '../../../core/protocol/contract';

const sorting = { name: '名称', modifiedAt: '修改时间', type: '类型', size: '大小' } as const;
const SIDEBAR_MIN_WIDTH = 160;
const SIDEBAR_MAX_WIDTH = 360;
const DRAWER_WIDTH = 280;

/** 切换项目后 selected 可能仍指向上一个项目的条目：不属于当前根的一律回落到根。 */
export function currentContainerOf(activeKey: string | null, rootId: string | null): string | null {
  const byId = new Map(
    useWorkspaceStore.getState().workspace.entries.map((entry) => [entry.id, entry]),
  );
  const withinRoot = (id: string): boolean => {
    if (!rootId) return true;
    const seen = new Set<string>();
    for (
      let current = byId.get(id);
      current && !seen.has(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined
    ) {
      if (current.id === rootId) return true;
      seen.add(current.id);
    }
    return false;
  };
  const entry = activeKey ? byId.get(activeKey) : undefined;
  if (!entry) return rootId;
  const folder = entry.kind === 'folder' || entry.kind === 'project' ? entry.id : entry.parentId;
  return folder && withinRoot(folder) ? folder : rootId;
}

export function WorkbenchExplorer({
  projectId,
  activeDocKey,
  onAction,
  onOpenDocument,
  onOpenToSide,
  onCreated,
}: {
  projectId: string | null;
  activeDocKey: string | null;
  onAction: (action: EntryAction | 'link', id: string | null) => void;
  onOpenDocument: (key: string) => void;
  onOpenToSide: (key: string) => void;
  onCreated: (entry: WorkspaceEntry) => void;
}) {
  const entries = useWorkspaceStore((s) => s.workspace.entries);
  const libraryRoot = useWorkspaceStore((s) => `${s.workspace.directory}/workspace`);
  const rootId = entries.some((entry) => entry.id === projectId) ? projectId : null;
  const root = entries.find((e) => e.id === rootId);
  const remoteRoot = Boolean(root?.remoteId);
  const connections = useRemoteConnections();
  const activity = useRemoteActivity((s) => s.byProject);
  const selected = useTreeState((s) => s.selected);
  const expanded = useTreeState((s) => s.expanded);
  const query = useTreeState((s) => s.query);
  const pendingCreate = useTreeState((s) => s.pendingCreate);
  const { width, resizing, onValueChange, onResizingChange } =
    usePreferenceWidth('workspaceSidebarWidth');
  const collapsed = usePreferences((s) => s.workspaceSidebarCollapsed);
  const mobileOpen = useMobileDrawer((s) => s.drawer === 'explorer');
  const narrow = useExplorerState((s) => s.narrow);
  const viewportWidth = useViewportWidth();
  const drawerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!narrow || !mobileOpen) return;
    drawerRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') useMobileDrawer.getState().setDrawer(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [narrow, mobileOpen]);

  const expand = (id: string, open: boolean) => useTreeState.getState().expand(id, open);
  const container = () =>
    projectId === null ? null : currentContainerOf(selected ?? activeDocKey, rootId);

  const selectEntry = (id: string) => {
    const item = useWorkspaceStore.getState().workspace.entries.find((entry) => entry.id === id);
    if (!item) {
      if (parseRemoteNodeId(id)) onOpenDocument(id);
      return;
    }
    if (item.kind === 'folder' || item.kind === 'project') {
      useTreeState.getState().select(id);
      expand(id, !expanded.includes(id));
    } else onOpenDocument(id);
  };

  const openToSide = (key: string) => {
    const item = useWorkspaceStore.getState().workspace.entries.find((entry) => entry.id === key);
    if (item?.kind === 'folder' || item?.kind === 'project') selectEntry(key);
    else onOpenToSide(key);
  };

  const keepDocument = (key: string) =>
    void useAppNavigation.getState().openDocument(key, { keep: true });

  const openProject = (id: string) => {
    void useAppNavigation.getState().openProject(id);
    useMobileDrawer.getState().setDrawer(null);
  };

  const [dragged, setDragged] = useState<string[]>([]);
  const [drop, setDrop] = useState<{ id: string | null; label: string } | null>(null);
  const clipboard = useTreeState((s) => s.clipboard);
  const [sortBy, setSortBy] = useState<keyof typeof sorting>('name');
  const fileDrop = (event: DragEvent<HTMLDivElement>) => {
    const external = event.dataTransfer.types.includes('Files');
    if (!external && !dragged.length) return;
    const folder = (event.target as Element).closest<HTMLElement>('[data-drop-folder]')?.dataset
      .dropFolder;
    const id = folder || rootId;
    const copy = external || (window.dela?.platform === 'darwin' ? event.altKey : event.ctrlKey);
    const allowed = external || dragged.every((source) => canMoveEntry(entries, source, id));
    event.preventDefault();
    event.dataTransfer.dropEffect = allowed ? (copy ? 'copy' : 'move') : 'none';
    if (event.type === 'drop') {
      setDrop(null);
      setDragged([]);
      if (!allowed) return;
      if (external) importDropped(Array.from(event.dataTransfer.files), id);
      else void runEntryWork(() => changeEntries(dragged, copy ? 'copy' : 'move', id));
      return;
    }
    if (!allowed) {
      setDrop(null);
      return;
    }
    const path =
      (id && parseRemoteNodeId(id)?.path) ||
      entries.find((entry) => entry.id === id)?.path ||
      id ||
      libraryRoot;
    const host = root?.remoteId && remoteDestination(connections[root.remoteId]);
    const verb = external ? (remoteRoot ? '上传至' : '导入副本至') : copy ? '复制到' : '移动到';
    const label = `${verb} ${host ? host + ':' : ''}${path}`;
    if (drop?.id !== id || drop.label !== label) setDrop({ id, label });
  };
  const importDropped = (files: File[], targetId: string | null) =>
    importDroppedFiles(files, targetId, rootId, (target) => {
      expand(target ?? personalLibraryId, true);
    });
  const [portsForProject, setPortsForProject] = useState<string | null>(null);
  const remoteAction = (action: RemoteEntryAction, id: string) => {
    const remote = parseRemoteNodeId(id);
    if (!remote) return;
    void runEntryWork(async () => {
      if (action === 'download') await workspaceClient.downloadRemoteFile(remote);
      else await workspaceClient.openRemoteFile(remote);
    });
  };
  const startCreate = (kind: 'file' | 'folder', parentId: string | null) => {
    if (projectId === null) expand(personalLibraryId, true);
    const target = parentId ?? rootId;
    const chain = target ? ancestorChainOf(entries, target) : [];
    useTreeState.setState((s) => ({ expanded: [...new Set([...s.expanded, ...chain])] }));
    useTreeState.getState().startCreate({ kind, parentId: target });
  };
  // 名称输入框空名失焦即取消，必须等菜单的焦点回收结束再建行。
  const afterMenuClose = useAfterMenuClose();
  const pending: ExplorerPending | null = pendingCreate && {
    ...pendingCreate,
    onCancel: () => useTreeState.getState().cancelCreate(),
    onSubmit: async (name) => {
      try {
        const { parentId, kind } = pendingCreate;
        const created = await workspaceClient.create({ name, parentId, kind });
        useTreeState.getState().cancelCreate();
        await useWorkspaceStore.getState().refresh();
        onCreated(created);
        return null;
      } catch (cause) {
        return errorMessage(cause);
      }
    },
  };

  const treeAction = (action: EntryAction, id: string | null) => {
    if (action === 'note') startCreate('file', id);
    else if (action === 'folder') startCreate('folder', id);
    else if (action === 'import' || action === 'importFolder')
      importFromDialog(id, action === 'import' ? 'file' : 'folder');
    else if (action === 'promote' && id)
      promoteEntry(id, (pid) => void useAppNavigation.getState().openProject(pid));
    else onAction(action, id);
  };

  // 窄屏抽屉只看 mobileOpen：忽略宽屏折叠残留，否则折叠目录后缩窗会永远打不开目录。
  const visible = narrow ? mobileOpen : !collapsed;
  const effectiveWidth = Math.min(width, Math.max(200, Math.round(viewportWidth * 0.28)));
  const personalOpen = expanded.includes(personalLibraryId) || Boolean(query.trim());
  const searchLabel = remoteRoot
    ? '查找远端文件'
    : projectId === null
      ? '筛选资料'
      : '筛选项目文件';
  const libraryProps = {
    query,
    expanded,
    onExpand: expand,
    selected: activeDocKey,
    onOpen: onOpenDocument,
    onOpenToSide,
    onLink: (key: string) => onAction('link', key),
  };

  const fileTree = (
    <ProjectFileTree
      key={rootId}
      onDragItems={(ids) => {
        setDragged(ids);
        if (!ids.length) setDrop(null);
      }}
      dropTarget={drop?.id}
      sortBy={sortBy}
      entries={entries}
      expanded={expanded}
      pending={pending}
      onAction={treeAction}
      onExpand={expand}
      onOpenProject={openProject}
      onOpenToSide={openToSide}
      onActivate={keepDocument}
      libraryRoot={projectId === null ? libraryRoot : undefined}
      onRemoteAction={remoteAction}
      onSelect={selectEntry}
      query={query}
      rootId={rootId}
      selected={activeDocKey ?? selected}
    />
  );

  return (
    <>
      {narrow && mobileOpen && (
        <div
          aria-hidden="true"
          className={cn(overlayFade, 'absolute inset-0 z-20 bg-scrim')}
          onMouseDown={() => useMobileDrawer.getState().setDrawer(null)}
        />
      )}
      <div
        className={cn(
          'relative min-h-0 shrink-0 overflow-hidden transition-[width] duration-base ease-out motion-reduce:transition-none max-md:max-w-[85vw]',
          resizing && 'transition-none',
        )}
        style={{ width: narrow ? (mobileOpen ? DRAWER_WIDTH : 0) : visible ? effectiveWidth : 0 }}
      >
        <aside
          ref={drawerRef}
          aria-label="工作台目录"
          inert={!visible}
          tabIndex={-1}
          className={cn(
            'absolute inset-y-0 left-0 flex min-h-0 flex-col bg-surface transition-opacity duration-base motion-reduce:transition-none max-md:z-drawer max-md:shadow-overlay',
            !visible && 'pointer-events-none opacity-0',
          )}
          style={{ width: narrow ? DRAWER_WIDTH : effectiveWidth }}
        >
          <PanelHeader className="ps-10" variant="plain">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  className="min-w-0 flex-1 truncate text-left text-xs font-medium text-ink-2 transition-colors duration-base hover:text-ink"
                  onClick={() => useTreeState.getState().select(rootId)}
                  title={
                    remoteRoot ? undefined : projectId ? (root?.name ?? '项目与文件夹') : '资料'
                  }
                  type="button"
                >
                  {projectId ? (root?.name ?? '项目与文件夹') : '资料'}
                </button>
              </TooltipTrigger>
              {remoteRoot && root && (
                <TooltipContent className="px-2.5 py-2" side="bottom">
                  <RemoteConnectionTip
                    activity={activity[root.id]}
                    connection={connections[root.remoteId!]}
                    project={root}
                  />
                </TooltipContent>
              )}
            </Tooltip>
            <div className="flex shrink-0 items-center gap-0.5">
              {!remoteRoot && root?.kind === 'project' && projectMenus.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      aria-label="项目云盘"
                      title="项目云盘"
                      variant="ghost"
                      size="icon-xs"
                      className="hover:bg-hover-strong"
                    >
                      {projectMenuIcons.length > 0 ? (
                        projectMenuIcons.map((Icon, index) => <Icon key={index} />)
                      ) : (
                        <Cloud strokeWidth={1.8} />
                      )}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {projectMenus.map((Menu, index) => (
                      <Menu key={index} projectId={root.id} />
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {remoteRoot && rootId && (
                <>
                  <Button
                    aria-label="预览远端端口"
                    className="hover:bg-hover-strong"
                    onClick={() => setPortsForProject(rootId)}
                    size="icon-xs"
                    title="预览远端端口"
                    variant="ghost"
                  >
                    <Globe />
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        aria-label="传输远端项目文件"
                        className="hover:bg-hover-strong"
                        size="icon-xs"
                        title="传输远端项目文件"
                        variant="ghost"
                      >
                        <ArrowDownUp />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => importFromDialog(rootId, 'file')}>
                        <FileInput />
                        上传本地文件
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => importFromDialog(rootId, 'folder')}>
                        <FolderInput />
                        上传本地文件夹
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() =>
                          root?.path && remoteAction('download', remoteNodeId(rootId, root.path))
                        }
                      >
                        <Download />
                        下载项目文件夹到本地
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    aria-label="新建"
                    className="hover:bg-hover-strong"
                    size="icon-xs"
                    title="新建"
                    variant="ghost"
                  >
                    <Plus />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" onCloseAutoFocus={afterMenuClose.onCloseAutoFocus}>
                  {clipboard && (
                    <DropdownMenuItem onSelect={() => pasteEntries(rootId)}>
                      <ClipboardPaste />
                      粘贴到根目录
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    onSelect={() => {
                      const parentId = container();
                      afterMenuClose.defer(() => startCreate('file', parentId));
                    }}
                  >
                    <FilePlus2 />
                    新建文件
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      const parentId = container();
                      afterMenuClose.defer(() => startCreate('folder', parentId));
                    }}
                  >
                    <FolderPlus />
                    新建文件夹
                  </DropdownMenuItem>
                  {!remoteRoot && (
                    <>
                      <DropdownMenuItem onSelect={() => importFromDialog(container(), 'file')}>
                        <FileInput />
                        导入本地文件
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => importFromDialog(container(), 'folder')}>
                        <FolderInput />
                        导入本地文件夹
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                aria-label="全部收起"
                className="hover:bg-hover-strong"
                onClick={() => useTreeState.getState().collapseAll()}
                size="icon-xs"
                title="全部收起"
                variant="ghost"
              >
                <ChevronsDownUp />
              </Button>
            </div>
          </PanelHeader>
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" id="workspace-explorer">
            {drop && (
              <div
                role="status"
                className="pointer-events-none absolute inset-x-2 bottom-2 z-10 rounded-control bg-surface px-3 py-2 text-xs text-ink shadow-overlay [overflow-wrap:anywhere]"
              >
                {drop.label}
              </div>
            )}
            <div className="mx-2 mb-1 flex items-center gap-1">
              <SearchInput
                aria-label={searchLabel}
                className="flex-1"
                onChange={(e) => useTreeState.getState().setQuery(e.target.value)}
                placeholder={remoteRoot ? '按文件名或路径查找…' : searchLabel + '…'}
                value={query}
              />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    title={`按${sorting[sortBy]}排序`}
                    aria-label="文件排序"
                  >
                    <ArrowDownWideNarrow />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {(Object.keys(sorting) as (keyof typeof sorting)[]).map((key) => (
                    <DropdownMenuItem key={key} onSelect={() => setSortBy(key)}>
                      按{sorting[key]}排序{sortBy === key && <Check className="ml-auto" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div
              className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden md:mr-1"
              // 点空白处回到项目根：之后的新建落在二级，而不是沿用上次选中的子文件夹。
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  event.currentTarget.focus();
                  useTreeState.getState().select(rootId);
                }
              }}
              onDoubleClick={(event) => {
                if (event.target === event.currentTarget) startCreate('file', container());
              }}
              tabIndex={-1}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget || !clipboard) return;
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') {
                  event.preventDefault();
                  pasteEntries(rootId);
                }
              }}
              onDragOver={fileDrop}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  setDrop(null);
              }}
              onDrop={fileDrop}
            >
              {projectId === null ? (
                <>
                  {sources.libraries('before-files').map(({ key, Library }) => (
                    <Library key={key} {...libraryProps} />
                  ))}
                  <button
                    type="button"
                    aria-expanded={personalOpen}
                    className="flex h-8 w-full items-center gap-1 px-3 text-left text-xs font-medium text-ink-3 hover:text-ink"
                    onClick={() => expand(personalLibraryId, !personalOpen)}
                  >
                    <CollapsibleChevron open={personalOpen} />
                    <HardDrive className="size-4 shrink-0" />
                    <span className="truncate" title="我的文件">
                      我的文件
                    </span>
                  </button>
                  {personalOpen && <div className="pl-3">{fileTree}</div>}
                  {sources.libraries('after-files').map(({ key, Library }) => (
                    <Library key={key} {...libraryProps} />
                  ))}
                </>
              ) : (
                fileTree
              )}
            </div>
          </div>
        </aside>
      </div>
      <Resizable
        className={narrow || !visible ? 'hidden' : undefined}
        label="调整目录宽度"
        max={SIDEBAR_MAX_WIDTH}
        min={SIDEBAR_MIN_WIDTH}
        onValueChange={onValueChange}
        onResizingChange={onResizingChange}
        value={width}
      />
      {portsForProject !== null && (
        <RemotePortsDialog
          onClose={() => setPortsForProject(null)}
          open
          projectId={portsForProject}
        />
      )}
    </>
  );
}
