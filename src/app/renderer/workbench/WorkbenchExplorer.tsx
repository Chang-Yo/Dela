// 工作台目录侧栏的装配层：项目文件树 + 同步来的资料；树的展开/筛选/选中态在 navigation/store。
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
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
  Search,
  X,
} from 'lucide-react';
import type { WorkspaceEntry } from '../../../modules/workspace/contract';
import { parseRemoteNodeId, remoteNodeId } from '../../../modules/remotes/contract';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { PanelHeader } from '../../../ui/panel-header';
import { CollapsibleChevron } from '../../../ui/collapsible';
import { SearchInput } from '../../../ui/search-input';
import { Resizable } from '../../../ui/resizable';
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
import { ProjectHoverCard } from '../navigation/ProjectHoverCard';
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
import { ExplorerToggleButton, useExplorerDrawer, useExplorerState } from './explorer-state';
import { useWorkbenchLayout } from './layout-store';
import { walkGroups } from './layout-schema';
import { cn } from '../../../ui/lib/cn';
import { drawerFromLeft, overlayFade } from '../../../ui/lib/motion';
import { workspaceClient, useWorkspaceStore } from '../../../modules/workspace/view';
import { errorMessage } from '../../../core/protocol/contract';

const SIDEBAR_MIN_WIDTH = 160;
const CHAT_COLUMN_WIDTH = 300;

function ExplorerHeader({
  label,
  placeholder,
  onCloseDrawer,
  children,
}: {
  label: string;
  placeholder: string;
  onCloseDrawer?: () => void;
  children: ReactNode;
}) {
  const query = useTreeState((s) => s.query);
  const setQuery = useTreeState((s) => s.setQuery);
  const searchButton = useRef<HTMLButtonElement>(null);
  const open = query !== null;
  const action = open ? '关闭搜索' : label;
  const close = () => {
    setQuery(null);
    searchButton.current?.focus();
  };

  return (
    <PanelHeader
      className="relative gap-0.5 border-b border-line md:ps-9"
      variant="plain"
      onKeyDown={(event) => {
        if (!open || event.key !== 'Escape') return;
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        event.preventDefault();
        close();
      }}
    >
      <div
        inert={open}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-1 transition-[opacity,translate] duration-slow ease-out-strong motion-reduce:transition-none',
          open && '-translate-x-1 opacity-0',
        )}
      >
        {children}
      </div>
      <div className="pointer-events-none absolute inset-x-1 top-1">
        <div
          id="workspace-explorer-search"
          className={cn(
            'ml-auto h-8 overflow-hidden rounded-control bg-field shadow-hairline transition-[width,opacity] duration-slow ease-out-strong motion-reduce:transition-none focus-within:shadow-focus',
            open ? 'pointer-events-auto w-full' : 'w-8 opacity-0',
          )}
        >
          {open && (
            <SearchInput
              autoFocus
              aria-label={label}
              className="pe-8 [&_input]:placeholder:text-ellipsis"
              onChange={(event) => setQuery(event.target.value)}
              placeholder={placeholder}
              value={query}
              variant="ghost"
            />
          )}
        </div>
      </div>
      <Tooltip content={action}>
        <Button
          ref={searchButton}
          aria-controls="workspace-explorer-search"
          aria-expanded={open}
          aria-label={action}
          className="relative hover:bg-hover-strong"
          onClick={() => (open ? close() : setQuery(''))}
          size="icon-xs"
          variant="ghost"
        >
          {open ? <X /> : <Search />}
        </Button>
      </Tooltip>
      {onCloseDrawer && !open && (
        <Tooltip content="关闭目录">
          <Button
            aria-label="关闭目录"
            className="hover:bg-hover-strong"
            onClick={onCloseDrawer}
            size="icon-xs"
            variant="ghost"
          >
            <X />
          </Button>
        </Tooltip>
      )}
    </PanelHeader>
  );
}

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
  const selected = useTreeState((s) => s.selected);
  const expanded = useTreeState((s) => s.expanded);
  const search = useTreeState((s) => s.query);
  const query = search ?? '';
  const pendingCreate = useTreeState((s) => s.pendingCreate);
  const { width, resizing, onValueChange, onResizingChange } =
    usePreferenceWidth('workspaceSidebarWidth');
  const collapsed = usePreferences((s) => s.workspaceSidebarCollapsed);
  const mobileOpen = useMobileDrawer((s) => s.drawer === 'explorer');
  const narrow = useExplorerDrawer();
  const sideBySide = useWorkbenchLayout(
    (s) =>
      s.root.type === 'split' && walkGroups(s.root).some((g) => g.active?.startsWith('sidechat:')),
  );
  const [maxWidth, setMaxWidth] = useState(() => Math.floor(window.innerWidth / 2));
  const drawerRef = useRef<HTMLElement>(null);

  // 左侧导航也能伸缩，只按文件树和编辑区共用的空间计算上限。
  const observeWorkbench = (panel: HTMLDivElement) => {
    const workbench = panel.parentElement!;
    const update = () => {
      const available = workbench.clientWidth;
      // 给主会话和旁问各留一列。放不下目录时沿用窄屏抽屉，保留用户原来的目录宽度。
      const remaining = sideBySide ? available - 2 * CHAT_COLUMN_WIDTH : available;
      const compactSplit = sideBySide && remaining < SIDEBAR_MIN_WIDTH;
      setMaxWidth(Math.min(Math.floor(available / 2), Math.max(SIDEBAR_MIN_WIDTH, remaining)));
      if (compactSplit !== useExplorerState.getState().compactSplit) {
        useExplorerState.setState({ compactSplit });
        if (!compactSplit && useMobileDrawer.getState().drawer === 'explorer')
          useMobileDrawer.getState().setDrawer(null);
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(workbench);
    return () => observer.disconnect();
  };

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
  const minWidth = Math.min(SIDEBAR_MIN_WIDTH, maxWidth);
  const effectiveWidth = Math.min(maxWidth, Math.max(minWidth, width));
  const personalOpen = expanded.includes(personalLibraryId) || Boolean(query.trim());
  const searchLabel = remoteRoot
    ? '查找远程文件'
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
      {(!visible || search === null) && (
        <ExplorerToggleButton className="absolute left-2 top-2 z-overlay" />
      )}
      {narrow && mobileOpen && (
        <div
          aria-hidden="true"
          className={cn(overlayFade, 'absolute inset-0 z-20 bg-scrim')}
          onMouseDown={() => useMobileDrawer.getState().setDrawer(null)}
        />
      )}
      <div
        ref={observeWorkbench}
        className={cn(
          'relative min-h-0 shrink-0 transition-[width] duration-base ease-out motion-reduce:transition-none',
          !narrow && 'overflow-clip',
          resizing && 'transition-none',
        )}
        style={{ width: narrow ? 0 : visible ? effectiveWidth : 0 }}
      >
        <aside
          ref={drawerRef}
          aria-label="工作台目录"
          inert={!visible}
          tabIndex={-1}
          className={cn(
            '@container/explorer flex min-h-0 flex-col',
            narrow
              ? cn(
                  'nav-drawer absolute inset-y-0 left-0 z-drawer w-70 max-w-[85vw] bg-surface shadow-overlay',
                  mobileOpen ? drawerFromLeft : 'hidden',
                )
              : cn(
                  'absolute inset-y-0 left-0 transition-opacity duration-base motion-reduce:transition-none',
                  !visible && 'pointer-events-none opacity-0',
                ),
          )}
          style={narrow ? undefined : { width: effectiveWidth }}
        >
          <ExplorerHeader
            label={searchLabel}
            onCloseDrawer={narrow ? () => useMobileDrawer.getState().setDrawer(null) : undefined}
            placeholder={remoteRoot ? '按文件名或路径查找…' : searchLabel + '…'}
          >
            <ProjectHoverCard
              project={root}
              connection={root?.remoteId ? connections[root.remoteId] : undefined}
              side="bottom"
            >
              <button
                className={cn(
                  'min-w-0 flex-1 truncate text-left text-xs font-medium text-ink-2 transition-colors duration-base hover:text-ink',
                  projectId && 'explorer-project-title',
                )}
                onClick={() => useTreeState.getState().select(rootId)}
                type="button"
              >
                {projectId ? (root?.name ?? '项目与文件夹') : '资料'}
              </button>
            </ProjectHoverCard>
            <div
              className={cn(
                'flex min-w-0 items-center gap-0.5 *:min-w-0 *:shrink [&_svg]:max-w-3/4',
                projectId && 'explorer-project-actions',
              )}
            >
              {!remoteRoot && root?.kind === 'project' && projectMenus.length > 0 && (
                <DropdownMenu>
                  <Tooltip content="项目云盘">
                    <DropdownMenuTrigger asChild>
                      <Button
                        aria-label="项目云盘"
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
                  </Tooltip>
                  <DropdownMenuContent align="end">
                    {projectMenus.map((Menu, index) => (
                      <Menu key={index} projectId={root.id} />
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {remoteRoot && rootId && (
                <>
                  <Tooltip content="预览远程端口">
                    <Button
                      aria-label="预览远程端口"
                      className="hover:bg-hover-strong"
                      onClick={() => setPortsForProject(rootId)}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <Globe />
                    </Button>
                  </Tooltip>
                  <DropdownMenu>
                    <Tooltip content="传输远程项目文件">
                      <DropdownMenuTrigger asChild>
                        <Button
                          aria-label="传输远程项目文件"
                          className="hover:bg-hover-strong"
                          size="icon-xs"
                          variant="ghost"
                        >
                          <ArrowDownUp />
                        </Button>
                      </DropdownMenuTrigger>
                    </Tooltip>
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
                <Tooltip content="新建">
                  <DropdownMenuTrigger asChild>
                    <Button
                      aria-label="新建"
                      className="hover:bg-hover-strong"
                      size="icon-xs"
                      variant="ghost"
                    >
                      <Plus />
                    </Button>
                  </DropdownMenuTrigger>
                </Tooltip>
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
              <Tooltip content="全部收起">
                <Button
                  aria-label="全部收起"
                  className="hover:bg-hover-strong"
                  onClick={() => useTreeState.getState().collapseAll()}
                  size="icon-xs"
                  variant="ghost"
                >
                  <ChevronsDownUp />
                </Button>
              </Tooltip>
            </div>
          </ExplorerHeader>
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" id="workspace-explorer">
            {drop && (
              <div
                role="status"
                className="floating-panel pointer-events-none absolute inset-x-2 bottom-2 z-10 rounded-control bg-surface px-3 py-2 text-xs text-ink shadow-overlay wrap-anywhere"
              >
                {drop.label}
              </div>
            )}
            <div
              className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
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
        className={
          narrow || !visible
            ? 'hidden'
            : 'before:block before:h-10 before:border-b before:border-line'
        }
        label="调整目录宽度"
        max={maxWidth}
        min={minWidth}
        onValueChange={onValueChange}
        onResizingChange={onResizingChange}
        value={effectiveWidth}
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
