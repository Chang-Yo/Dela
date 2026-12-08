import { useEffect, useRef, type DragEvent, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Pin, X } from 'lucide-react';
import type { GroupNode } from '../../../modules/workspace/contract';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '../../../ui/context-menu';
import { cn } from '../../../ui/lib/cn';
import { useHorizontalWheel } from '../../../ui/hooks/use-horizontal-wheel';
import { useWorkbenchLayout } from './layout-store';
import { iconOf, titleOf } from './registry';
import { encodeTabDrag, hasTabDrag, parseTabDrag, setCurrentTabDrag, tabDragType } from './tab-dnd';
import { GroupToolbar } from './GroupToolbar';
import { Button } from '../../../ui/button';
import type { TabId } from '../../../core/protocol/workbench';

export function TabBar({ group, unfocused }: { group: GroupNode; unfocused: boolean }) {
  const queryClient = useQueryClient();
  const openTab = useWorkbenchLayout((s) => s.openTab);
  const closeTab = useWorkbenchLayout((s) => s.closeTab);
  const closeTabs = useWorkbenchLayout((s) => s.closeTabs);
  const moveTab = useWorkbenchLayout((s) => s.moveTab);
  const togglePin = useWorkbenchLayout((s) => s.togglePin);
  const keepTab = useWorkbenchLayout((s) => s.keepTab);
  const listRef = useHorizontalWheel<HTMLDivElement>();
  const tabRefs = useRef(new Map<TabId, HTMLDivElement>());

  useEffect(() => {
    if (!group.active) return;
    listRef.current
      ?.querySelector('[data-active="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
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
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!hasTabDrag(event.dataTransfer)) return;
    if (event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    const payload = parseTabDrag(event.dataTransfer.getData(tabDragType));
    setCurrentTabDrag(null);
    if (!payload) return;
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-tab]');
    let index = group.tabs.length;
    if (target) {
      const tab = target.dataset.tab as TabId;
      index = Math.max(0, group.tabs.indexOf(tab));
      const rect = target.getBoundingClientRect();
      if (event.clientX > rect.left + rect.width / 2) index += 1;
    }
    moveTab(payload.tabId, payload.fromGroup, group.id, index);
  };

  const activeTab = group.active;
  if (!group.tabs.length) return null;

  return (
    <div className="@container flex h-10 min-w-0 shrink-0 items-center bg-surface px-2">
      <div
        ref={listRef}
        role="tablist"
        aria-label={activeTab ? `标签页：${titleOf(activeTab, queryClient)}` : '工作组标签页'}
        className="ml-7 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-card bg-inset p-1 [scrollbar-width:none]"
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        {group.tabs.map((tab) => {
          const active = group.active === tab;
          const isPinned = group.pinned?.includes(tab) ?? false;
          const isPreview = group.preview === tab;
          const Icon = iconOf(tab);
          const title = titleOf(tab, queryClient);
          return (
            <ContextMenu key={tab}>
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
                  className={cn(
                    'group/tab relative flex h-7 min-w-32 max-w-56 shrink-0 select-none items-center gap-1.5 px-2 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
                    active
                      ? 'rounded-control bg-surface text-ink shadow-hairline'
                      : 'rounded-control text-ink-3 hover:bg-hover hover:text-ink',
                  )}
                  onClick={() => openTab(tab, group.id)}
                  onDoubleClick={() => keepTab(tab, group.id)}
                  onKeyDown={(event) => onTabKeyDown(event, tab)}
                  onDragStart={(event) => {
                    setCurrentTabDrag({ tabId: tab, fromGroup: group.id });
                    event.dataTransfer.effectAllowed = 'move';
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
                      'min-w-0 flex-1 truncate px-0.5 text-left text-xs',
                      isPreview && 'italic',
                      unfocused && 'opacity-55',
                    )}
                    title={isPreview ? `${title}（预览，双击保留）` : title}
                  >
                    {title}
                  </span>
                  {isPinned ? (
                    <Button
                      variant="ghost"
                      size="icon-2xs"
                      aria-label="取消固定标签"
                      title="已固定，点击取消固定"
                      tabIndex={-1}
                      onClick={(event) => {
                        event.stopPropagation();
                        togglePin(tab, group.id);
                      }}
                    >
                      <Pin />
                    </Button>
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
              <ContextMenuContent>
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
              </ContextMenuContent>
            </ContextMenu>
          );
        })}
      </div>
      <GroupToolbar group={group} />
    </div>
  );
}
