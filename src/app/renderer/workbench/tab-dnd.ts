import { tabKinds, type TabId } from '@dela/platform/protocol/workbench';
import type { GroupNode } from '../../../modules/workspace/contract';

export const tabDragType = 'application/x-dela-tab';

export interface TabDragPayload {
  tabId: TabId;
  fromGroup: string;
}

const tabIdPattern = new RegExp(`^(?:${tabKinds.join('|')}):.+$`);

export function encodeTabDrag(payload: TabDragPayload): string {
  return JSON.stringify(payload);
}

export function parseTabDrag(raw: string | null | undefined): TabDragPayload | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<TabDragPayload>;
    if (
      typeof value.tabId !== 'string' ||
      !tabIdPattern.test(value.tabId) ||
      typeof value.fromGroup !== 'string' ||
      !value.fromGroup
    )
      return null;
    return { tabId: value.tabId as TabId, fromGroup: value.fromGroup };
  } catch {
    return null;
  }
}

export function hasTabDrag(dataTransfer: { types: readonly string[] }): boolean {
  return dataTransfer.types.includes(tabDragType);
}

export function tabMoveIndex(
  group: GroupNode,
  tabId: TabId,
  pinned: boolean,
  targetIndex?: number,
): number {
  const previousIndex = group.tabs.indexOf(tabId);
  const insertionIndex =
    targetIndex !== undefined && previousIndex >= 0 && previousIndex < targetIndex
      ? targetIndex - 1
      : targetIndex;
  const pinnedCount = (group.pinned ?? []).filter((tab) => tab !== tabId).length;
  const upper = pinned ? pinnedCount : group.tabs.length - (previousIndex >= 0 ? 1 : 0);
  return Math.max(pinned ? 0 : pinnedCount, Math.min(insertionIndex ?? upper, upper));
}

const edgeZones = ['left', 'right', 'top', 'bottom'] as const;
export type EdgeZone = (typeof edgeZones)[number];

// VS Code editorDropTarget：标签进入外沿 10% 才分屏，左右方向在角落占宽度的三分之一。
// 触发带和预览尺寸分开：预览应显示最终的二等分范围。
const EDGE_DROP_BAND = 0.1;

export function tabDropZone(x: number, y: number): EdgeZone | null {
  if (x > EDGE_DROP_BAND && x < 1 - EDGE_DROP_BAND && y > EDGE_DROP_BAND && y < 1 - EDGE_DROP_BAND)
    return null;
  if (x < 1 / 3) return 'left';
  if (x > 2 / 3) return 'right';
  return y < 0.5 ? 'top' : 'bottom';
}

// dragover 阶段浏览器隐藏 DataTransfer 正文，内部拖拽身份从 dragstart 保存到 dragend。
let currentTabDrag: TabDragPayload | null = null;

export function setCurrentTabDrag(payload: TabDragPayload | null): void {
  currentTabDrag = payload;
}

export function getCurrentTabDrag(): TabDragPayload | null {
  return currentTabDrag;
}
