// 类型与校验 schema 的唯一事实来源是 modules/workspace/layout.ts；本文件是 renderer 侧的树操作适配层。
import {
  ratioMax,
  ratioMin,
  workbenchLayoutSchema,
  type GroupNode,
  type LayoutNode,
  type WorkbenchLayout,
} from '../../../modules/workspace/contract';
import { parseTerminalTabId } from '../../../modules/terminal/contract';

export type {
  GroupNode,
  LayoutNode,
  SplitNode,
  SplitOrientation,
  WorkbenchLayout,
} from '../../../modules/workspace/contract';
export {
  maxLayoutNodes,
  maxTabsPerGroup,
  ratioMax,
  ratioMin,
} from '../../../modules/workspace/contract';

function normalizeGroup(group: GroupNode): GroupNode {
  // 旧版 terminal:{项目} 标签没有终端 id，升级后丢弃；终端会话本就不跨重启保留。
  const tabs = group.tabs.filter(
    (tab) => !tab.startsWith('terminal:') || parseTerminalTabId(tab) !== null,
  );
  const pinned = [...new Set(group.pinned ?? [])].filter((tab) => tabs.includes(tab));
  const active = group.active && !tabs.includes(group.active) ? (tabs[0] ?? null) : group.active;
  const preview =
    group.preview && tabs.includes(group.preview) && !pinned.includes(group.preview)
      ? group.preview
      : undefined;
  return {
    ...group,
    tabs: [...pinned, ...tabs.filter((tab) => !pinned.includes(tab))],
    active,
    pinned: pinned.length ? pinned : undefined,
    preview,
  };
}

export function parseWorkbenchLayout(value: unknown): WorkbenchLayout | null {
  const parsed = workbenchLayoutSchema.safeParse(value);
  if (!parsed.success) return null;
  let root = parsed.data.root;
  for (const group of walkGroups(root)) root = updateGroup(root, group.id, normalizeGroup);
  return { ...parsed.data, root };
}

export function clampRatio(ratio: number): number {
  return Number.isFinite(ratio) ? Math.min(ratioMax, Math.max(ratioMin, ratio)) : 0.5;
}

export function countNodes(node: LayoutNode): number {
  return node.type === 'group'
    ? 1
    : 1 + node.children.reduce((sum, child) => sum + countNodes(child), 0);
}

export function splitDepth(node: LayoutNode): number {
  return node.type === 'group' ? 0 : 1 + Math.max(...node.children.map(splitDepth));
}

export function walkGroups(node: LayoutNode): GroupNode[] {
  return node.type === 'group' ? [node] : node.children.flatMap(walkGroups);
}

export function findGroup(node: LayoutNode, id: string): GroupNode | null {
  return walkGroups(node).find((group) => group.id === id) ?? null;
}

/** 取「未被占用的最小组 id」，避免进程重启后计数器复位与已存布局撞名。 */
export function nextGroupId(root: LayoutNode): string {
  const used = new Set(walkGroups(root).map((group) => group.id));
  let n = 1;
  while (used.has(`g${n}`)) n += 1;
  return `g${n}`;
}

export function updateGroup(
  node: LayoutNode,
  id: string,
  update: (group: GroupNode) => GroupNode,
): LayoutNode {
  return replaceGroupNode(node, id, update);
}

export function replaceGroupNode(
  node: LayoutNode,
  id: string,
  next: (group: GroupNode) => LayoutNode,
): LayoutNode {
  if (node.type === 'group') return node.id === id ? next(node) : node;
  return { ...node, children: node.children.map((child) => replaceGroupNode(child, id, next)) };
}

export function removeGroup(node: LayoutNode, id: string): LayoutNode {
  if (node.type === 'group') return node;
  const remaining = node.children
    .filter((child) => !(child.type === 'group' && child.id === id))
    .map((child) => removeGroup(child, id));
  if (remaining.length === 1) return remaining[0]!;
  return { ...node, children: remaining };
}

export function nodeAtPath(root: LayoutNode, path: readonly number[]): LayoutNode | null {
  let node: LayoutNode | null = root;
  for (const index of path) {
    if (!node || node.type !== 'split') return null;
    node = node.children[index] ?? null;
  }
  return node;
}

export function replaceAtPath(
  node: LayoutNode,
  path: readonly number[],
  next: LayoutNode,
): LayoutNode {
  if (!path.length) return next;
  if (node.type !== 'split') return node;
  const head = path[0];
  if (head === undefined) return node;
  const rest = path.slice(1);
  const child = node.children[head];
  if (child === undefined) return node;
  const children = [...node.children];
  children[head] = replaceAtPath(child, rest, next);
  return { ...node, children };
}

export function createDefaultLayout(): WorkbenchLayout {
  const root: GroupNode = { type: 'group', id: 'primary', tabs: [], active: null };
  return { root, focus: 'primary' };
}

export function withGroupFocus(
  root: LayoutNode,
  focus: string,
  history: string[],
): WorkbenchLayout {
  const ids = new Set(walkGroups(root).map((group) => group.id));
  ids.delete(focus);
  const recentGroups = [...new Set(history)].filter((id) => ids.has(id));
  return { root, focus, recentGroups: recentGroups.length ? recentGroups : undefined };
}

export function collapseEmptyGroups(layout: WorkbenchLayout): WorkbenchLayout {
  const prune = (node: LayoutNode): LayoutNode | null => {
    if (node.type === 'group') return node.tabs.length || node.locked ? node : null;
    const children = node.children
      .map(prune)
      .filter((child): child is LayoutNode => child !== null);
    if (!children.length) return null;
    if (children.length === 1) return children[0]!;
    return { ...node, children };
  };
  const root = prune(layout.root) ?? walkGroups(layout.root)[0] ?? createDefaultLayout().root;
  const groups = walkGroups(root);
  const focus = groups.some((group) => group.id === layout.focus) ? layout.focus : groups[0]!.id;
  return withGroupFocus(root, focus, layout.recentGroups ?? []);
}
