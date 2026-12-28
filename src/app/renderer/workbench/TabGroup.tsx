// 标签组：标签栏 + 内容宿主 + 边缘拖放分屏。
// 同组只挂载活动标签；组内非活动标签状态由内容组件本地保留与否自决。
import { Suspense, useEffect, useRef, useState, type DragEvent } from 'react';
import type { GroupNode } from '../../../modules/workspace/contract';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { cn } from '../../../ui/lib/cn';
import { GroupEmptyState } from './GroupEmptyState';
import { openFiles } from '../navigation/view';
import { explorerFileDragType, localPathsOf } from '../../../modules/workspace/view';
import { useWorkbenchLayout } from './layout-store';
import { draggedTabReference } from './open-target';
import { kindOf, registry, useTabInfo } from './registry';
import { TabBar } from './TabBar';
import {
  getCurrentTabDrag,
  hasTabDrag,
  parseTabDrag,
  setCurrentTabDrag,
  tabDragType,
  tabDropZone,
  type EdgeZone,
} from './tab-dnd';
import { formatByName } from '../../../core/protocol/files';
import { parseChatTabId, type TabId } from '../../../core/protocol/workbench';

function TabSuspenseFallback() {
  return <div className="min-h-0 min-w-0 flex-1" />;
}

function GroupTabContent({ groupId, tabId }: { groupId: string; tabId: TabId }) {
  const Component = registry[kindOf(tabId)].component;
  return (
    <Suspense fallback={<TabSuspenseFallback />}>
      <Component key={`${groupId}:${tabId}`} groupId={groupId} tabId={tabId} />
    </Suspense>
  );
}

const dropPreviewClass: Record<EdgeZone | 'center', string> = {
  left: 'top-0 left-0 h-full w-1/2',
  right: 'top-0 left-1/2 h-full w-1/2',
  top: 'top-0 left-0 h-1/2 w-full',
  bottom: 'top-1/2 left-0 h-1/2 w-full',
  center: 'top-0 left-0 h-full w-full',
};

export function TabGroup({ group, onNewChat }: { group: GroupNode; onNewChat: () => void }) {
  const unfocused = useWorkbenchLayout((s) => s.focus !== group.id);
  const focusGroup = useWorkbenchLayout((s) => s.focusGroup);
  const moveTab = useWorkbenchLayout((s) => s.moveTab);
  const moveTabToEdge = useWorkbenchLayout((s) => s.moveTabToEdge);
  const [dropPreview, setDropPreview] = useState<{
    zone: EdgeZone | 'center';
    visible: boolean;
    files?: boolean;
  }>({
    zone: 'center',
    visible: false,
  });
  const contentRef = useRef<HTMLDivElement>(null);
  const clearDropPreview = () =>
    setDropPreview((previous) => (previous.visible ? { ...previous, visible: false } : previous));

  useEffect(() => {
    if (!dropPreview.visible) return;
    const clear = () => setDropPreview((previous) => ({ ...previous, visible: false }));
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => {
      window.removeEventListener('dragend', clear);
      window.removeEventListener('drop', clear);
    };
  }, [dropPreview.visible]);

  const zoneAt = (event: DragEvent<HTMLElement>) => {
    const rect = contentRef.current!.getBoundingClientRect();
    return tabDropZone(
      (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height,
    );
  };

  const dropsInChat = (event: DragEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (!target.closest('[data-chat-drop]')) return false;
    const data = event.dataTransfer;
    if (data.types.includes('Files') || data.types.includes(explorerFileDragType)) return true;
    // 标签靠外沿仍然分屏，输入框即使贴边也始终可接收引用。
    return Boolean(
      draggedTabReference(data) && (!zoneAt(event) || target.closest('[data-slot="prompt-input"]')),
    );
  };
  const opensFiles = (event: DragEvent<HTMLElement>) => {
    const data = event.dataTransfer;
    if (data.types.includes(explorerFileDragType)) return true;
    if (!data.types.includes('Files')) return false;
    const target = event.target as HTMLElement;
    if (parseChatTabId(group.active) && contentRef.current?.contains(target)) return false;
    // Markdown 源码编辑器原有的图片拖入会插入图片引用。
    return !(
      target.closest('.cm-editor') &&
      group.active &&
      formatByName(group.active) === 'markdown' &&
      data.items?.length &&
      Array.from(data.items).every((item) => item.type.startsWith('image/'))
    );
  };
  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (dropsInChat(event)) {
      clearDropPreview();
      return;
    }
    if (opensFiles(event)) {
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'copy';
      if (!dropPreview.visible || !dropPreview.files)
        setDropPreview({ zone: 'center', visible: true, files: true });
      return;
    }
    if (!hasTabDrag(event.dataTransfer)) {
      clearDropPreview();
      return;
    }
    if (!contentRef.current?.contains(event.target as Node)) {
      clearDropPreview();
      return;
    }
    event.preventDefault();
    if (!(event.target as HTMLElement).closest('[data-chat-drop]')) event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    const zone = zoneAt(event);
    const sameGroup = getCurrentTabDrag()?.fromGroup === group.id;
    if (sameGroup && (!zone || group.tabs.length === 1)) {
      clearDropPreview();
      return;
    }
    const previewZone = zone ?? 'center';
    setDropPreview((previous) =>
      previous.visible && !previous.files && previous.zone === previewZone
        ? previous
        : { zone: previewZone, visible: true },
    );
  };
  const onDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      clearDropPreview();
    }
  };
  const onDrop = (event: DragEvent<HTMLElement>) => {
    if (dropsInChat(event)) {
      clearDropPreview();
      focusGroup(group.id);
      return;
    }
    if (opensFiles(event)) {
      event.preventDefault();
      event.stopPropagation();
      clearDropPreview();
      const ids = event.dataTransfer.getData(explorerFileDragType);
      const paths = ids ? ids.split('\n') : localPathsOf(Array.from(event.dataTransfer.files));
      void openFiles(paths, group.id);
      return;
    }
    if (!hasTabDrag(event.dataTransfer)) return;
    if (!contentRef.current?.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    const zone = zoneAt(event);
    clearDropPreview();
    const payload = parseTabDrag(event.dataTransfer.getData(tabDragType));
    setCurrentTabDrag(null);
    if (!payload) return;
    if (!zone && payload.fromGroup === group.id) return;
    if (zone) moveTabToEdge(payload.tabId, payload.fromGroup, group.id, zone);
    else moveTab(payload.tabId, payload.fromGroup, group.id);
  };

  const active = group.active;
  const { titleOf } = useTabInfo(group.tabs);

  return (
    <section
      aria-label={active ? `工作组：${titleOf(active)}` : '工作组'}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden @container"
      onPointerDown={() => focusGroup(group.id)}
      onDragOverCapture={onDragOver}
      onDragLeave={onDragLeave}
      onDropCapture={onDrop}
    >
      <TabBar group={group} unfocused={unfocused} />
      <div ref={contentRef} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {active ? (
          <div
            aria-labelledby={`tab-${group.id}-${active}`}
            className="flex min-h-0 min-w-0 flex-1 flex-col"
            id={`tabpanel-${group.id}`}
            role="tabpanel"
          >
            <ErrorBoundary key={active} title="此标签遇到错误">
              <GroupTabContent groupId={group.id} tabId={active} />
            </ErrorBoundary>
          </div>
        ) : (
          <GroupEmptyState locked={group.locked} onNewChat={onNewChat} />
        )}
        {/* 预览覆盖正文、不染组背景；半屏与实际二等分结果一致。 */}
        <div
          aria-hidden
          className={cn(
            'pointer-events-none absolute z-10 rounded-card bg-accent-tint ring-1 ring-inset ring-accent/30 transition-[top,left,width,height,opacity] duration-base ease-out motion-reduce:transition-none',
            dropPreviewClass[dropPreview.zone],
            dropPreview.visible ? 'opacity-100' : 'opacity-0',
          )}
        >
          {dropPreview.files && (
            <div className="flex h-full items-center justify-center">
              <span className="floating-panel rounded-control bg-surface px-3 py-2 text-sm text-ink shadow-overlay">
                打开原件
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
