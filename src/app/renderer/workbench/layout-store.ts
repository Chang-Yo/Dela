import { create } from 'zustand';
import {
  type GroupNode,
  type LayoutNode,
  type SplitOrientation,
  type WorkbenchLayout,
  relocateWorkspacePath,
} from '../../../modules/workspace/contract';
import {
  clampRatio,
  collapseEmptyGroups,
  countNodes,
  createDefaultLayout,
  findGroup,
  maxLayoutNodes,
  maxTabsPerGroup,
  nextGroupId,
  nodeAtPath,
  parseWorkbenchLayout,
  removeGroup,
  replaceAtPath,
  replaceGroupNode,
  updateGroup,
  walkGroups,
  withGroupFocus,
} from './layout-schema';
import { tabMoveIndex, type EdgeZone } from './tab-dnd';
import { workspaceClient } from '../../../modules/workspace/view';
import { useTerminalStore } from '../../../modules/terminal/view';
import { parseTerminalTabId } from '../../../modules/terminal/contract';
import { useBrowserStore } from '../../../modules/browser/view';
import { browserTabId } from '../../../modules/browser/contract';
import { showToast } from '../../../ui/toast';
import { errorMessage } from '../../../core/protocol/contract';
import { parseChatTabId, type TabId } from '../../../core/protocol/workbench';

const PERSIST_DEBOUNCE_MS = 800;

const CAPACITY_LIMIT_REACHED = '工作组容量已达上限，已忽略本次操作';

function notifyCapacityLimit() {
  showToast({ variant: 'error', title: CAPACITY_LIMIT_REACHED });
}

/** 文件与资料是「看一眼」的内容，会话、终端、审阅一旦打开就是要留着的工作现场。 */
export function previewable(tabId: TabId): boolean {
  return tabId.startsWith('document:');
}

type Store = WorkbenchLayout & {
  projectId: string | null;
  ready: boolean;
  pendingReveal: { tabs: TabId[]; projectId: string | null; keep: boolean } | null;
  init(projectId: string | null): Promise<void>;
  reveal(tabId: TabId, projectId: string | null, keep?: boolean): void;
  openTab(
    tabId: TabId,
    targetGroupId?: string,
    options?: { preview?: boolean; aside?: boolean },
  ): void;
  keepTab(tabId: TabId, groupId?: string): void;
  closeTab(tabId: TabId, groupId?: string): void;
  closeTabs(groupId: string, mode: 'others' | 'right' | 'all', anchor?: TabId): void;
  togglePin(tabId: TabId, groupId: string): void;
  toggleGroupLock(groupId: string): void;
  moveTab(tabId: TabId, fromGroupId: string, toGroupId: string, targetIndex?: number): void;
  moveTabToEdge(tabId: TabId, fromGroupId: string, targetGroupId: string, zone: EdgeZone): void;
  splitGroup(groupId: string, orientation: SplitOrientation, emptyNew?: boolean): void;
  setRatio(path: number[], ratio: number): void;
  focusGroup(groupId: string): void;
  relocatePaths(from: string, to: string): void;
  persistTimer: ReturnType<typeof setTimeout> | null;
  pendingSaves: Promise<boolean>[];
  initToken: number;
};

function saveLayoutNow() {
  if (typeof window === 'undefined' || !window.dela) return Promise.resolve(false);
  const { projectId, root, focus, recentGroups } = useWorkbenchLayout.getState();
  const pending = workspaceClient
    .saveLayout({ projectId, layout: { root, focus, recentGroups } })
    .then(() => true)
    .catch(() => false);
  useWorkbenchLayout.setState((state) => ({ pendingSaves: [...state.pendingSaves, pending] }));
  void pending.then(() =>
    useWorkbenchLayout.setState((state) => ({
      pendingSaves: state.pendingSaves.filter((save) => save !== pending),
    })),
  );
  return pending;
}

export async function saveWorkbenchLayout(): Promise<boolean> {
  const { persistTimer } = useWorkbenchLayout.getState();
  if (persistTimer) clearTimeout(persistTimer);
  useWorkbenchLayout.setState({ persistTimer: null });
  const previous = await Promise.all(useWorkbenchLayout.getState().pendingSaves);
  if (previous.some((saved) => !saved)) return false;
  if (!useWorkbenchLayout.getState().ready) return true;
  return saveLayoutNow();
}

export function closeTabEverywhere(tabId: TabId): void {
  for (const group of walkGroups(useWorkbenchLayout.getState().root))
    if (group.tabs.includes(tabId)) useWorkbenchLayout.getState().closeTab(tabId, group.id);
}

export function closeSessionTabs(sessionId: string) {
  for (const group of walkGroups(useWorkbenchLayout.getState().root)) {
    for (const tab of group.tabs) {
      const chat = parseChatTabId(tab);
      if (chat?.sessionId === sessionId || chat?.parentId === sessionId)
        useWorkbenchLayout.getState().closeTab(tab, group.id);
    }
  }
}

function schedulePersist() {
  const { persistTimer } = useWorkbenchLayout.getState();
  if (persistTimer) clearTimeout(persistTimer);
  useWorkbenchLayout.setState({
    persistTimer: setTimeout(() => {
      useWorkbenchLayout.setState({ persistTimer: null });
      saveLayoutNow();
    }, PERSIST_DEBOUNCE_MS),
  });
}

/** 去抖窗口内项目切换时冲刷在途保存：此刻快照仍属旧项目（init 尚未覆盖状态），立即落库。 */
function flushPersist() {
  const { persistTimer } = useWorkbenchLayout.getState();
  if (!persistTimer) return;
  clearTimeout(persistTimer);
  useWorkbenchLayout.setState({ persistTimer: null });
  saveLayoutNow();
}

function setFocusedLayout(root: LayoutNode, focus: string) {
  const { focus: previous, recentGroups = [] } = useWorkbenchLayout.getState();
  useWorkbenchLayout.setState(withGroupFocus(root, focus, [previous, ...recentGroups]));
  schedulePersist();
}

function findOpenGroup(
  { root, focus, recentGroups = [], ready }: Store,
  tabId: TabId,
  targetGroupId?: string,
  aside = false,
): GroupNode | undefined {
  const groups = walkGroups(root);
  const target = groups.find((group) => group.id === targetGroupId);
  if (target) return target;

  const focused = groups.find((group) => group.id === focus)!;
  const existing = focused.tabs.includes(tabId)
    ? focused
    : groups.find((group) => group.tabs.includes(tabId));
  // 只有文件允许在侧边对照同一份内容，会话、终端和审阅复用已有标签。
  if (aside && (previewable(tabId) || !existing)) {
    const right = groups[groups.indexOf(focused) + 1];
    if (right && (!right.locked || right.tabs.includes(tabId))) return right;
    if (ready && focused.active) return undefined;
  }
  if (existing) return existing;
  if (!focused.locked) return focused;
  for (const id of recentGroups) {
    const group = groups.find((node) => node.id === id);
    if (group && !group.locked) return group;
  }
  return groups.find((group) => !group.locked);
}

function splitWithTab(
  root: LayoutNode,
  groupId: string,
  orientation: SplitOrientation,
  active: TabId | null,
  preview = false,
) {
  const newGroup: GroupNode = {
    type: 'group',
    id: nextGroupId(root),
    tabs: active ? [active] : [],
    active,
    preview: preview && active ? active : undefined,
  };
  const nextRoot = replaceGroupNode(root, groupId, (group) => ({
    type: 'split',
    orientation,
    ratio: 0.5,
    children: [group, newGroup],
  }));
  if (countNodes(nextRoot) > maxLayoutNodes) {
    notifyCapacityLimit();
    return;
  }
  setFocusedLayout(nextRoot, newGroup.id);
}

export const useWorkbenchLayout = create<Store>((set, get) => ({
  projectId: null,
  root: createDefaultLayout().root,
  focus: 'primary',
  ready: false,
  pendingReveal: null,
  persistTimer: null,
  pendingSaves: [],
  initToken: 0,

  relocatePaths: (from, to) => {
    const remapTab = (tab: TabId): TabId => {
      if (!tab.startsWith('document:')) return tab;
      const colon = tab.indexOf(':');
      return `${tab.slice(0, colon)}:${relocateWorkspacePath(tab.slice(colon + 1), from, to)}` as TabId;
    };
    let root = get().root;
    for (const group of walkGroups(root))
      root = updateGroup(root, group.id, (current) => ({
        ...current,
        tabs: [...new Set(current.tabs.map(remapTab))],
        active: current.active ? remapTab(current.active) : null,
        preview: current.preview ? remapTab(current.preview) : undefined,
        ...(current.pinned ? { pinned: [...new Set(current.pinned.map(remapTab))] } : {}),
      }));
    set({ root });
    schedulePersist();
  },

  reveal: (tabId, projectId, keep = false) => {
    if (get().ready && get().projectId === projectId) {
      const parentId = parseChatTabId(tabId)?.parentId;
      if (parentId) {
        // 从首页过来时主会话还没有标签。先定位它，再沿用工作台的锁组与分屏规则。
        const main = `chat:${parentId}` as const;
        get().openTab(main);
        const group = findGroup(get().root, get().focus);
        if (group?.active !== main) return;
        if (!group.locked) get().toggleGroupLock(group.id);
        if (group.tabs.includes(tabId)) {
          get().moveTabToEdge(tabId, group.id, group.id, 'right');
          return;
        }
      }
      get().openTab(tabId, undefined, { preview: previewable(tabId) });
      if (keep) get().keepTab(tabId, get().focus);
      return;
    }
    const pending = get().pendingReveal;
    const tabs =
      keep && pending?.keep && pending.projectId === projectId ? [...pending.tabs, tabId] : [tabId];
    set({ pendingReveal: { tabs, projectId, keep } });
  },

  init: async (projectId) => {
    // 同项目布局已在用（home↔工作台切换会重挂载宿主）：复用现态，不再置 ready=false 重走 IPC，免得切换瞬间空白。
    if (get().ready && get().projectId === projectId) return;
    flushPersist();
    const token = get().initToken + 1;
    set({ initToken: token, ready: false });
    let saved: WorkbenchLayout | null = null;
    // 读取失败时保留磁盘上的已存布局：把默认布局写回会覆盖掉实际存在的保存。
    let loadFailed = false;
    if (typeof window !== 'undefined' && window.dela) {
      try {
        saved = await workspaceClient.layout(projectId);
      } catch (cause) {
        loadFailed = true;
        showToast({ variant: 'error', title: '布局载入失败', description: errorMessage(cause) });
      }
    }
    if (token !== get().initToken) return;
    const next = collapseEmptyGroups(parseWorkbenchLayout(saved) ?? createDefaultLayout());
    set({ projectId, ...next, ready: true });
    const { pendingReveal } = get();
    if (pendingReveal) {
      set({ pendingReveal: null });
      if (pendingReveal.projectId === projectId)
        for (const tab of pendingReveal.tabs) get().reveal(tab, projectId, pendingReveal.keep);
    }
    if (!loadFailed) schedulePersist();
  },

  openTab: (tabId, targetGroupId, options) => {
    const { root, focus } = get();
    const group = findOpenGroup(get(), tabId, targetGroupId, options?.aside);
    if (!group) {
      splitWithTab(root, focus, 'vertical', tabId, options?.preview);
      return;
    }
    if (group.tabs.includes(tabId)) {
      if (group.active === tabId && focus === group.id) return;
      const nextRoot = updateGroup(root, group.id, (node) => ({ ...node, active: tabId }));
      setFocusedLayout(nextRoot, group.id);
      return;
    }
    const replaced = options?.preview ? group.preview : undefined;
    if (!replaced && group.tabs.length >= maxTabsPerGroup) {
      notifyCapacityLimit();
      return;
    }
    const nextRoot = updateGroup(root, group.id, (node) => ({
      ...node,
      tabs: replaced
        ? node.tabs.map((tab) => (tab === replaced ? tabId : tab))
        : [...node.tabs, tabId],
      active: tabId,
      preview: options?.preview ? tabId : node.preview,
    }));
    setFocusedLayout(nextRoot, group.id);
  },

  keepTab: (tabId, groupId) => {
    const { root } = get();
    const group = groupId
      ? findGroup(root, groupId)
      : walkGroups(root).find((node) => node.preview === tabId);
    if (!group || group.preview !== tabId) return;
    set({ root: updateGroup(root, group.id, (node) => ({ ...node, preview: undefined })) });
    schedulePersist();
  },

  closeTab: (tabId, groupId) => {
    const { root, focus } = get();
    const group = findGroup(root, groupId ?? focus);
    if (!group || !group.tabs.includes(tabId)) return;
    const index = group.tabs.indexOf(tabId);
    const tabs = group.tabs.filter((tab) => tab !== tabId);
    const active = group.active === tabId ? (tabs[index] ?? tabs[index - 1] ?? null) : group.active;
    let nextRoot = updateGroup(root, group.id, (node) => {
      const pinned = node.pinned?.filter((tab) => tab !== tabId);
      return {
        ...node,
        tabs,
        active,
        pinned: pinned?.length ? pinned : undefined,
        preview: node.preview === tabId ? undefined : node.preview,
      };
    });
    let nextFocus = focus;
    if (!tabs.length && root.type === 'split') {
      const order = walkGroups(root).map((node) => node.id);
      const position = order.indexOf(group.id);
      const neighbor = order[position + 1] ?? order[position - 1] ?? null;
      nextRoot = removeGroup(nextRoot, group.id);
      nextFocus = neighbor ?? walkGroups(nextRoot)[0]!.id;
    }
    setFocusedLayout(nextRoot, nextFocus);
    const terminal = parseTerminalTabId(tabId);
    if (terminal && !walkGroups(nextRoot).some((node) => node.tabs.includes(tabId)))
      void useTerminalStore
        .getState()
        .close(terminal.terminalId)
        .catch((cause) => {
          console.error(cause);
          showToast({ variant: 'error', title: '关闭终端失败', description: errorMessage(cause) });
        });
    if (tabId.startsWith('browser:')) void useBrowserStore.getState().close(tabId);
  },

  closeTabs: (groupId, mode, anchor) => {
    const group = findGroup(get().root, groupId);
    if (!group) return;
    const anchorTab = anchor ?? group.active;
    const index = anchorTab ? group.tabs.indexOf(anchorTab) : -1;
    const pinned = group.pinned ?? [];
    const notPinned = (tab: TabId) => !pinned.includes(tab);
    const victims =
      mode === 'all'
        ? group.tabs.filter(notPinned)
        : anchorTab && index >= 0
          ? mode === 'others'
            ? group.tabs.filter((tab) => tab !== anchorTab && notPinned(tab))
            : group.tabs.slice(index + 1).filter(notPinned)
          : [];
    for (const victim of victims) get().closeTab(victim, groupId);
  },

  toggleGroupLock: (groupId) => {
    const { root } = get();
    if (!findGroup(root, groupId)) return;
    set({
      root: updateGroup(root, groupId, (group) => ({
        ...group,
        locked: group.locked ? undefined : true,
      })),
    });
    schedulePersist();
  },

  togglePin: (tabId, groupId) => {
    const { root } = get();
    const group = findGroup(root, groupId);
    if (!group?.tabs.includes(tabId)) return;
    const pinned = group.pinned ?? [];
    const nextPinned = pinned.includes(tabId)
      ? pinned.filter((tab) => tab !== tabId)
      : [...pinned, tabId];
    const tabs = [...nextPinned, ...group.tabs.filter((tab) => !nextPinned.includes(tab))];
    set({
      root: updateGroup(root, groupId, (node) => ({
        ...node,
        tabs,
        pinned: nextPinned.length ? nextPinned : undefined,
        preview: node.preview === tabId ? undefined : node.preview,
      })),
    });
    schedulePersist();
  },

  moveTab: (tabId, fromGroupId, toGroupId, targetIndex) => {
    const { root } = get();
    const source = findGroup(root, fromGroupId);
    const destination = findGroup(root, toGroupId);
    if (!source || !destination || !source.tabs.includes(tabId)) return;
    const sameGroup = fromGroupId === toGroupId;
    const sourceTabs = source.tabs.filter((tab) => tab !== tabId);
    const destinationTabs = destination.tabs.filter((tab) => tab !== tabId);
    if (destinationTabs.length >= maxTabsPerGroup) {
      notifyCapacityLimit();
      return;
    }
    const staysPinned = source.pinned?.includes(tabId) ?? false;
    const index = tabMoveIndex(destination, tabId, staysPinned, targetIndex);
    destinationTabs.splice(index, 0, tabId);
    // 目标组固定区按合并后的 tabs 顺序重建，恒为其前缀；拖入未固定副本时顺带剔除
    // 目标组里同 id 的陈旧固定引用，否则前缀不变量会被破坏。
    const pinnedSet = new Set(destination.pinned ?? []);
    if (staysPinned) pinnedSet.add(tabId);
    else pinnedSet.delete(tabId);
    const nextPinned = destinationTabs.filter((tab) => pinnedSet.has(tab));
    let nextRoot = updateGroup(root, fromGroupId, (group) => {
      const preview = group.preview === tabId ? undefined : group.preview;
      if (sameGroup)
        return {
          ...group,
          tabs: destinationTabs,
          active: group.active,
          pinned: nextPinned.length ? nextPinned : undefined,
          preview,
        };
      const pinned = group.pinned?.filter((tab) => tab !== tabId);
      return {
        ...group,
        tabs: sourceTabs,
        active: source.active === tabId ? (sourceTabs.at(-1) ?? null) : source.active,
        pinned: pinned?.length ? pinned : undefined,
        preview,
      };
    });
    if (!sameGroup)
      nextRoot = updateGroup(nextRoot, toGroupId, (group) => ({
        ...group,
        tabs: destinationTabs,
        active: tabId,
        pinned: nextPinned.length ? nextPinned : undefined,
        preview: group.preview === tabId ? undefined : group.preview,
      }));
    if (!sameGroup && !sourceTabs.length) nextRoot = removeGroup(nextRoot, fromGroupId);
    setFocusedLayout(nextRoot, toGroupId);
  },

  moveTabToEdge: (tabId, fromGroupId, targetGroupId, zone) => {
    const { root } = get();
    const target = findGroup(root, targetGroupId);
    if (!target || !findGroup(root, fromGroupId)?.tabs.includes(tabId)) return;
    if (fromGroupId === targetGroupId && target.tabs.length === 1) return;
    const orientation: SplitOrientation =
      zone === 'left' || zone === 'right' ? 'vertical' : 'horizontal';
    const newGroup: GroupNode = { type: 'group', id: nextGroupId(root), tabs: [], active: null };
    const children = zone === 'left' || zone === 'top' ? [newGroup, target] : [target, newGroup];
    const nextRoot = replaceGroupNode(root, targetGroupId, () => ({
      type: 'split',
      orientation,
      ratio: 0.5,
      children,
    }));
    if (countNodes(nextRoot) > maxLayoutNodes) {
      notifyCapacityLimit();
      return;
    }
    set({ root: nextRoot });
    get().moveTab(tabId, fromGroupId, newGroup.id);
  },

  splitGroup: (groupId, orientation, emptyNew = false) => {
    const { root, projectId } = get();
    const group = findGroup(root, groupId);
    if (!group?.active) return;
    let tab = emptyNew ? null : group.active;
    // 一个网页只能显示在一处，分屏时在新组打开同一地址的另一个标签。
    if (tab?.startsWith('browser:')) {
      const copy = browserTabId(projectId, crypto.randomUUID());
      useBrowserStore.getState().duplicate(tab, copy);
      tab = copy;
    }
    splitWithTab(root, groupId, orientation, tab);
  },

  setRatio: (path, ratio) => {
    const { root } = get();
    const node = nodeAtPath(root, path);
    if (!node || node.type !== 'split') return;
    const next = clampRatio(ratio);
    if (next === node.ratio) return;
    set({ root: replaceAtPath(root, path, { ...node, ratio: next }) });
    schedulePersist();
  },

  focusGroup: (groupId) => {
    if (get().focus === groupId || !findGroup(get().root, groupId)) return;
    setFocusedLayout(get().root, groupId);
  },
}));
