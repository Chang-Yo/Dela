import {
  Fragment,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { Check, ChevronDown, Pin, X } from 'lucide-react';
import { RenameSessionDialog } from '../../../modules/chat/view';
import { parseRemoteNodeId } from '../../../modules/remotes/contract';
import { useWorkspaceStore, workspaceClient } from '../../../modules/workspace/view';
import { walkGroups } from './layout-schema';
import type { GroupNode } from '../../../modules/workspace/contract';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../../../ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useAfterMenuClose,
} from '../../../ui/dropdown-menu';
import { cn } from '../../../ui/lib/cn';
import { useHorizontalWheel } from '../../../ui/hooks/use-horizontal-wheel';
import { useWorkbenchLayout } from './layout-store';
import { useTabInfo } from './registry';
import {
  encodeTabDrag,
  getCurrentTabDrag,
  hasTabDrag,
  parseTabDrag,
  setCurrentTabDrag,
  tabDragType,
  tabMoveIndex,
} from './tab-dnd';
import { GroupToolbar } from './GroupToolbar';
import { useExplorerHidden } from './explorer-state';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { showToast } from '../../../ui/toast';
import { errorMessage } from '../../../core/protocol/contract';
import type { TabId } from '../../../core/protocol/workbench';

export function TabBar({ group, unfocused }: { group: GroupNode; unfocused: boolean }) {
  const { titleOf, iconOf } = useTabInfo(group.tabs);
  const root = useWorkbenchLayout((s) => s.root);
  const explorerHidden = useExplorerHidden();
  const groups = walkGroups(root);
  const entries = useWorkspaceStore((s) => s.workspace.entries);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const projectRoots = entries.flatMap((entry) =>
    entry.kind === 'project' && !entry.remoteId && entry.path
      ? [entry.path.replace(/[\\/]+$/, '')]
      : [],
  );
  // 项目根按最长前缀匹配：标签引用的条目不一定在镜像里，无法沿 parentId 上溯。
  const projectRootOf = (path: string) => {
    const normalize = (value: string) =>
      (/^(?:[a-z]:[\\/]|\\\\)/i.test(value) ? value.toLowerCase() : value).replaceAll('\\', '/');
    const target = normalize(path);
    return (
      projectRoots
        .filter((base) => target.startsWith(`${normalize(base)}/`))
        .sort((a, b) => b.length - a.length)[0] ?? null
    );
  };
  const files = new Map<
    TabId,
    { path: string; relativePath: string | null; revealId: string | null }
  >();
  for (const node of groups)
    for (const tab of node.tabs) {
      if (!tab.startsWith('document:') || tab.startsWith('document:source:')) continue;
      const id = tab.slice('document:'.length);
      const remote = parseRemoteNodeId(id);
      if (remote) {
        const base = byId.get(remote.projectId)?.path?.replace(/[\\/]+$/, '') ?? null;
        files.set(tab, {
          path: remote.path,
          relativePath:
            base && remote.path.startsWith(`${base}/`) ? remote.path.slice(base.length + 1) : null,
          revealId: null,
        });
        continue;
      }
      const entry = byId.get(id);
      const path = entry?.path ?? (/[\\/]/.test(id) ? id : null);
      if (!path) continue;
      const base = projectRootOf(path);
      files.set(tab, {
        path,
        relativePath: base ? path.slice(base.length + 1) : null,
        revealId: entry?.id ?? path,
      });
    }
  const copyPath = (text: string) =>
    void navigator.clipboard
      .writeText(text)
      .then(() => showToast({ variant: 'success', title: '路径已复制' }))
      .catch((cause: unknown) =>
        showToast({ variant: 'error', title: '复制路径失败', description: errorMessage(cause) }),
      );
  const revealInFolder = (id: string) =>
    void workspaceClient
      .openLocal(id)
      .catch((cause: unknown) =>
        showToast({ variant: 'error', title: '定位失败', description: errorMessage(cause) }),
      );
  const openTab = useWorkbenchLayout((s) => s.openTab);
  const closeTab = useWorkbenchLayout((s) => s.closeTab);
  const closeTabs = useWorkbenchLayout((s) => s.closeTabs);
  const moveTab = useWorkbenchLayout((s) => s.moveTab);
  const togglePin = useWorkbenchLayout((s) => s.togglePin);
  const keepTab = useWorkbenchLayout((s) => s.keepTab);
  const listRef = useHorizontalWheel<HTMLDivElement>();
  const tabRefs = useRef(new Map<TabId, HTMLDivElement>());
  const afterMenuClose = useAfterMenuClose();
  const [renameTab, setRenameTab] = useState<TabId | null>(null);
  const [preview, setPreview] = useState<{ tabId: TabId; index: number } | null>(null);
  const [crossDropIndex, setCrossDropIndex] = useState<number | null>(null);
  const [overflow, setOverflow] = useState({ left: false, right: false });
  const previewTabs = [...group.tabs];
  if (preview && previewTabs.includes(preview.tabId)) {
    previewTabs.splice(previewTabs.indexOf(preview.tabId), 1);
    previewTabs.splice(preview.index, 0, preview.tabId);
  }

  const changeTabLayout = (change: () => void) => {
    const list = listRef.current;
    if (!list) return;
    const first = new Map(
      [...tabRefs.current].map(([tab, element]) => [tab, element.getBoundingClientRect()]),
    );
    for (const element of tabRefs.current.values())
      for (const animation of element.getAnimations())
        if (animation.id === 'tab-reorder') animation.cancel();
    flushSync(change);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const last = new Map(
      [...tabRefs.current].map(([tab, element]) => [tab, element.getBoundingClientRect()]),
    );
    const style = getComputedStyle(list);
    for (const [tab, element] of tabRefs.current) {
      const before = first.get(tab);
      const after = last.get(tab)!;
      if (!before || before.left === after.left) continue;
      element.animate(
        [
          { transform: `translateX(${before.left - after.left}px)` },
          { transform: 'translateX(0)' },
        ],
        {
          id: 'tab-reorder',
          duration: parseFloat(style.getPropertyValue('--transition-duration-base')),
          easing: style.getPropertyValue('--ease-out-strong').trim(),
        },
      );
    }
  };

  const clearPreview = () => {
    setCrossDropIndex(null);
    if (preview) changeTabLayout(() => setPreview(null));
  };
  const finishDrag = useEffectEvent(() => {
    clearPreview();
    setCurrentTabDrag(null);
  });
  useEffect(() => {
    const tabs = tabRefs.current;
    const finish = () => finishDrag();
    window.addEventListener('dragend', finish);
    window.addEventListener('drop', finish);
    window.addEventListener('blur', finish);
    return () => {
      window.removeEventListener('dragend', finish);
      window.removeEventListener('drop', finish);
      window.removeEventListener('blur', finish);
      for (const element of tabs.values())
        for (const animation of element.getAnimations())
          if (animation.id === 'tab-reorder') animation.cancel();
    };
  }, []);

  // 命中区域始终按真实顺序计算，避免让位动画反复改变命中结果。
  const insertionAt = (clientX: number) => {
    const list = listRef.current!;
    const style = getComputedStyle(list);
    const gap = parseFloat(style.columnGap) || 0;
    let left = list.getBoundingClientRect().left + parseFloat(style.paddingLeft) - list.scrollLeft;
    for (const [index, tab] of group.tabs.entries()) {
      const width = tabRefs.current.get(tab)!.getBoundingClientRect().width;
      if (clientX < left + width / 2) return index;
      left += width + gap;
    }
    return group.tabs.length;
  };

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const syncOverflow = () => {
      const nextLeft = list.scrollLeft > 1;
      const nextRight = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
      setOverflow((current) =>
        current.left === nextLeft && current.right === nextRight
          ? current
          : { left: nextLeft, right: nextRight },
      );
    };
    const observer = new ResizeObserver(syncOverflow);
    observer.observe(list);
    list.addEventListener('scroll', syncOverflow, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener('scroll', syncOverflow);
    };
  }, [listRef, group.tabs.length]);

  useEffect(() => {
    const list = listRef.current;
    if (!list || !group.active) return;
    const reveal = () =>
      list
        .querySelector('[data-active="true"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [group.active]);

  const setTabRef = (tab: TabId) => (element: HTMLDivElement | null) => {
    if (element) tabRefs.current.set(tab, element);
    else tabRefs.current.delete(tab);
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>, tab: TabId) => {
    if (event.target !== event.currentTarget) return;
    const index = group.tabs.indexOf(tab);
    let targetIndex: number;
    switch (event.key) {
      case 'ArrowLeft':
        targetIndex = (index - 1 + group.tabs.length) % group.tabs.length;
        break;
      case 'ArrowRight':
        targetIndex = (index + 1) % group.tabs.length;
        break;
      case 'Home':
        targetIndex = 0;
        break;
      case 'End':
        targetIndex = group.tabs.length - 1;
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        openTab(tab, group.id);
        return;
      default:
        return;
    }
    event.preventDefault();
    const target = group.tabs[targetIndex]!;
    openTab(target, group.id);
    tabRefs.current.get(target)?.focus();
  };

  // 标签栏自身的拖放先于组处理（排序优先于入组/分屏），两个回调都 stopPropagation。
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasTabDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    const payload = getCurrentTabDrag();
    if (!payload) {
      clearPreview();
      return;
    }
    if (payload.fromGroup !== group.id || !group.tabs.includes(payload.tabId)) {
      if (preview) changeTabLayout(() => setPreview(null));
      const index = insertionAt(event.clientX);
      setCrossDropIndex((current) => (current === index ? current : index));
      return;
    }
    setCrossDropIndex(null);
    const index = tabMoveIndex(
      group,
      payload.tabId,
      group.pinned?.includes(payload.tabId) ?? false,
      insertionAt(event.clientX),
    );
    if (preview?.tabId === payload.tabId && preview.index === index) return;
    changeTabLayout(() => setPreview({ tabId: payload.tabId, index }));
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!hasTabDrag(event.dataTransfer)) return;
    if (event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    const payload = parseTabDrag(event.dataTransfer.getData(tabDragType));
    setCurrentTabDrag(null);
    setCrossDropIndex(null);
    if (!payload) {
      clearPreview();
      return;
    }
    const index = insertionAt(event.clientX);
    changeTabLayout(() => {
      setPreview(null);
      moveTab(payload.tabId, payload.fromGroup, group.id, index);
    });
  };

  const focusedIndicator =
    groups.length > 1 &&
    !unfocused &&
    'after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:h-0.5 after:bg-accent/70';
  const hasOverflow = overflow.left || overflow.right;
  const overflowMask =
    overflow.left && overflow.right
      ? 'linear-gradient(to right, transparent, black 1.5rem, black calc(100% - 1.5rem), transparent)'
      : overflow.left
        ? 'linear-gradient(to right, transparent, black 1.5rem)'
        : overflow.right
          ? 'linear-gradient(to right, black calc(100% - 1.5rem), transparent)'
          : undefined;

  const activeTab = group.active;
  if (!group.tabs.length)
    return (
      <div
        className={cn(
          'relative flex h-10 shrink-0 items-center justify-end border-b border-line px-2',
          focusedIndicator,
        )}
      >
        <GroupToolbar group={group} />
      </div>
    );

  return (
    <div
      className={cn(
        '@container relative flex h-10 min-w-0 shrink-0 items-center border-b border-line px-2',
        focusedIndicator,
      )}
    >
      <div
        ref={listRef}
        role="tablist"
        aria-label={activeTab ? `标签页：${titleOf(activeTab)}` : '工作组标签页'}
        style={overflowMask ? { maskImage: overflowMask } : undefined}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]',
          explorerHidden && groups[0]?.id === group.id && 'ml-7',
          preview && '[&_[role=tab]]:pointer-events-none',
        )}
        onDragOver={onDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) clearPreview();
        }}
        onDrop={onDrop}
      >
        {group.tabs.map((tab, tabIndex) => {
          const active = group.active === tab;
          const isPinned = group.pinned?.includes(tab) ?? false;
          const isPreview = group.preview === tab;
          const Icon = iconOf(tab);
          const title = titleOf(tab);
          const file = files.get(tab);
          const duplicates = file
            ? [...files].filter(([key]) => key !== tab && titleOf(key) === title)
            : [];
          let suffix = '';
          if (file && duplicates.length) {
            const parts = file.path.split(/[\\/]/).slice(0, -1);
            for (let count = 1; count <= parts.length; count++) {
              suffix = parts.slice(-count).join('/');
              if (
                !duplicates.some(
                  ([, other]) =>
                    other.path
                      .split(/[\\/]/)
                      .slice(-count - 1, -1)
                      .join('/') === suffix,
                )
              )
                break;
            }
          }
          return (
            <Fragment key={tab}>
              {crossDropIndex === tabIndex && (
                <span aria-hidden="true" className="h-5 w-0.5 shrink-0 rounded-full bg-accent" />
              )}
              <ContextMenu>
                <ContextMenuTrigger asChild>
                  <div
                    aria-controls={`tabpanel-${group.id}`}
                    aria-selected={active}
                    aria-label={isPinned ? `${title}（已固定）` : title}
                    data-tab={tab}
                    data-active={active}
                    draggable
                    id={`tab-${group.id}-${tab}`}
                    ref={setTabRef(tab)}
                    role="tab"
                    tabIndex={active ? 0 : -1}
                    style={{ order: preview ? previewTabs.indexOf(tab) : undefined }}
                    className={cn(
                      'group/tab relative flex h-7 min-w-32 max-w-56 shrink-0 select-none items-center gap-1.5 px-2 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent @max-xs:min-w-20 @max-xs:max-w-40',
                      preview?.tabId === tab && 'opacity-30',
                      active
                        ? 'rounded-control bg-selected font-medium text-ink'
                        : 'rounded-control text-ink-3 hover:bg-hover hover:text-ink',
                    )}
                    onClick={() => openTab(tab, group.id)}
                    onDoubleClick={() => keepTab(tab, group.id)}
                    onKeyDown={(event) => onTabKeyDown(event, tab)}
                    onDragStart={(event) => {
                      setCurrentTabDrag({ tabId: tab, fromGroup: group.id });
                      event.dataTransfer.effectAllowed =
                        tab.startsWith('browser:') || tab.startsWith('document:')
                          ? 'copyMove'
                          : 'move';
                      event.dataTransfer.setData(
                        tabDragType,
                        encodeTabDrag({ tabId: tab, fromGroup: group.id }),
                      );
                    }}
                    onDragEnd={() => setCurrentTabDrag(null)}
                    onAuxClick={(event) => {
                      if (event.button !== 1) return;
                      // 固定标签防误触：中键不关闭（本地取向），关闭走右键菜单；但始终拦下中键自动滚动。
                      event.preventDefault();
                      if (!isPinned) closeTab(tab, group.id);
                    }}
                  >
                    <Icon className="size-3.5 shrink-0 opacity-70" tabId={tab} />
                    <span
                      className={cn(
                        'flex min-w-0 flex-1 items-baseline gap-1.5 px-0.5 text-left text-xs',
                        isPreview && 'italic',
                        unfocused && 'opacity-55',
                      )}
                      title={
                        isPreview
                          ? `${file?.path ?? title}（预览，双击保留）`
                          : (file?.path ?? title)
                      }
                    >
                      <span className="truncate">{title}</span>
                      {suffix && (
                        <span className="max-w-1/2 shrink-0 truncate text-ink-3">{suffix}</span>
                      )}
                    </span>
                    {isPinned ? (
                      <Tooltip content="已固定，点击取消固定">
                        <Button
                          variant="ghost"
                          size="icon-2xs"
                          aria-label="取消固定标签"
                          tabIndex={-1}
                          onClick={(event) => {
                            event.stopPropagation();
                            togglePin(tab, group.id);
                          }}
                        >
                          <Pin />
                        </Button>
                      </Tooltip>
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon-2xs"
                        aria-hidden
                        aria-label="关闭标签"
                        className={cn(
                          'relative after:absolute after:-inset-1 after:content-[""]',
                          !active &&
                            'opacity-0 transition-opacity duration-base group-hover/tab:opacity-100 group-focus-within/tab:opacity-100 group-data-[state=open]/tab:opacity-100',
                        )}
                        tabIndex={-1}
                        onClick={(event) => {
                          event.stopPropagation();
                          closeTab(tab, group.id);
                        }}
                      >
                        <X />
                      </Button>
                    )}
                  </div>
                </ContextMenuTrigger>
                <ContextMenuContent onCloseAutoFocus={afterMenuClose.onCloseAutoFocus}>
                  {isPreview && (
                    <ContextMenuItem onSelect={() => keepTab(tab, group.id)}>保留</ContextMenuItem>
                  )}
                  <ContextMenuItem onSelect={() => togglePin(tab, group.id)}>
                    {isPinned ? '取消固定' : '固定'}
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => closeTab(tab, group.id)}>关闭</ContextMenuItem>
                  <ContextMenuItem onSelect={() => closeTabs(group.id, 'others', tab)}>
                    关闭其他
                  </ContextMenuItem>
                  <ContextMenuItem
                    disabled={
                      !group.tabs
                        .slice(group.tabs.indexOf(tab) + 1)
                        .some((right) => !(group.pinned ?? []).includes(right))
                    }
                    onSelect={() => closeTabs(group.id, 'right', tab)}
                  >
                    关闭右侧
                  </ContextMenuItem>
                  {tab.startsWith('chat:') && (
                    <>
                      <ContextMenuSeparator />
                      <ContextMenuItem
                        onSelect={() => afterMenuClose.defer(() => setRenameTab(tab))}
                      >
                        重命名会话
                      </ContextMenuItem>
                    </>
                  )}
                  {file && (
                    <>
                      <ContextMenuSeparator />
                      <ContextMenuItem onSelect={() => copyPath(file.path)}>
                        复制绝对路径
                      </ContextMenuItem>
                      <ContextMenuItem
                        disabled={!file.relativePath}
                        onSelect={() => {
                          if (file.relativePath) copyPath(file.relativePath);
                        }}
                      >
                        复制相对路径
                      </ContextMenuItem>
                      {file.revealId && (
                        <ContextMenuItem onSelect={() => revealInFolder(file.revealId!)}>
                          在文件夹中显示
                        </ContextMenuItem>
                      )}
                    </>
                  )}
                </ContextMenuContent>
              </ContextMenu>
            </Fragment>
          );
        })}
        {crossDropIndex === group.tabs.length && (
          <span aria-hidden="true" className="h-5 w-0.5 shrink-0 rounded-full bg-accent" />
        )}
      </div>
      {hasOverflow && (
        <DropdownMenu>
          <Tooltip content="全部标签">
            <DropdownMenuTrigger asChild>
              <Button aria-label="全部标签" className="shrink-0" size="icon-xs" variant="ghost">
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent align="end">
            {group.tabs.map((tab) => {
              const Icon = iconOf(tab);
              const title = titleOf(tab);
              return (
                <DropdownMenuItem key={tab} onSelect={() => openTab(tab, group.id)}>
                  <Icon className="size-3.5 shrink-0 opacity-70" tabId={tab} />
                  <span className="truncate">{title}</span>
                  {group.active === tab && <Check className="ml-auto" />}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <GroupToolbar group={group} />
      {renameTab && (
        <RenameSessionDialog
          sessionId={renameTab.slice('chat:'.length)}
          title={titleOf(renameTab)}
          onClose={() => setRenameTab(null)}
          restoreFocus={() => tabRefs.current.get(renameTab)?.focus({ preventScroll: true })}
        />
      )}
    </div>
  );
}
