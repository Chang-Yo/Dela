import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkbenchLayout } from '../../../../modules/workspace/contract';
import { createDefaultLayout, findGroup, splitDepth, walkGroups } from '../layout-schema';
import { tabKinds } from '../../../../core/protocol/workbench';
import { encodeTabDrag, parseTabDrag } from '../tab-dnd';

// 契约客户端在模块加载时取 bridge，须先于导入 store 装好。
const bridge = vi.hoisted(() => {
  const bridge = { invoke: vi.fn(), subscribe: () => () => {} };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { dela: { bridge } } });
  return bridge;
});
import { closeSessionTabs, useWorkbenchLayout } from '../layout-store';

const uuid = '00000000-0000-4000-8000-000000000002';

function installLayoutApi(get: (projectId: string | null) => WorkbenchLayout | null) {
  const layout = vi.fn(async (projectId: string | null) => get(projectId));
  const save = vi.fn(async (_input: { projectId: string | null; layout: WorkbenchLayout }) => {});
  bridge.invoke.mockImplementation((channel: string, input: never) =>
    channel === 'workspace:layout' ? layout(input) : save(input),
  );
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { dela: { bridge } } });
  return { layout, save };
}

function resetStore() {
  useWorkbenchLayout.setState({
    projectId: null,
    root: createDefaultLayout().root,
    focus: 'primary',
    recentGroups: undefined,
    pendingReveal: null,
    // init 对已就绪的同项目布局早退；测试统一从未就绪起步，保证每个用例都走真实加载路径。
    ready: false,
  });
}

const groups = () => walkGroups(useWorkbenchLayout.getState().root);
const state = () => useWorkbenchLayout.getState();

beforeEach(() => {
  vi.useFakeTimers();
  resetStore();
});

afterEach(() => {
  // 先让在途防抖回调跑完再清：clearAllTimers 不会触发回调置空 store 的 persistTimer，
  // 残留句柄会让下一个用例的 init 冲刷误判有在途保存。
  vi.runAllTimers();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('init', () => {
  it('首页旁问带入主会话并锁组，复用分栏，归档时一起关闭', async () => {
    installLayoutApi(() => null);
    state().reveal('sidechat:parent:first', null);
    await state().init(null);
    expect(groups()).toMatchObject([
      { active: 'chat:parent', locked: true },
      { active: 'sidechat:parent:first' },
    ]);
    state().reveal('sidechat:parent:second', null);
    state().reveal('sidechat:parent:first', null);
    expect(groups()).toMatchObject([
      { active: 'chat:parent', locked: true },
      {
        active: 'sidechat:parent:first',
        tabs: ['sidechat:parent:first', 'sidechat:parent:second'],
      },
    ]);
    state().openTab('document:other');
    closeSessionTabs('parent');
    expect(groups()).toMatchObject([{ active: 'document:other', tabs: ['document:other'] }]);
  });

  it('启动时成批打开的原件保留在独立标签中，不覆盖已有预览', async () => {
    installLayoutApi(() => null);
    state().reveal('document:/a.md', null, true);
    state().reveal('document:/b.md', null, true);
    await state().init(null);
    state().reveal('document:/preview.md', null);
    state().openTab('document:/c.md');
    state().reveal('document:/other.md', null);
    expect(groups()[0]?.tabs).toEqual([
      'document:/a.md',
      'document:/b.md',
      'document:/other.md',
      'document:/c.md',
    ]);
  });

  it.each(['note', 'preview'])('含旧 %s 标签的布局整体重置，仍可重新打开文件', async (kind) => {
    installLayoutApi(
      () =>
        ({
          root: {
            type: 'group',
            id: 'old',
            tabs: [`${kind}:file`, 'chat:session'],
            active: `${kind}:file`,
            pinned: ['chat:session'],
          },
          focus: 'old',
        }) as WorkbenchLayout,
    );
    await state().init(uuid);
    expect(state().root).toEqual(createDefaultLayout().root);
    state().openTab('document:file');
    expect(groups()[0]?.active).toBe('document:file');
  });

  it('布局加载期间关闭 ready，防止导航提前消费聊天标签', async () => {
    const { layout } = installLayoutApi(() => null);
    let finish!: (layout: WorkbenchLayout | null) => void;
    const pending = new Promise<WorkbenchLayout | null>((resolve) => {
      finish = resolve;
    });
    layout.mockReturnValue(pending);
    const loading = state().init(uuid);
    expect(state().ready).toBe(false);
    finish(null);
    await loading;
    expect(state().ready).toBe(true);
    expect(state().projectId).toBe(uuid);
  });

  it('按项目恢复有内容的标签，合并旧空组并修复焦点', async () => {
    const saved: WorkbenchLayout = {
      root: {
        type: 'split',
        orientation: 'horizontal',
        ratio: 0.6,
        children: [
          { type: 'group', id: 'primary', tabs: ['document:a'], active: 'document:a' },
          { type: 'group', id: 'secondary', tabs: [], active: null },
        ],
      },
      focus: 'secondary',
    };
    const seen: (string | null)[] = [];
    installLayoutApi((projectId) => {
      seen.push(projectId);
      return saved;
    });
    await state().init(uuid);
    expect(seen).toEqual([uuid]);
    expect(state().root).toEqual({
      type: 'group',
      id: 'primary',
      tabs: ['document:a'],
      active: 'document:a',
    });
    expect(state().focus).toBe('primary');
    expect(state().ready).toBe(true);
  });

  it('损坏的保存数据回退到空布局', async () => {
    installLayoutApi(
      () => ({ root: groupOf('broken'), focus: 'nope' }) as unknown as WorkbenchLayout,
    );
    await state().init(uuid);
    expect(groups()).toHaveLength(1);
    expect(findGroup(state().root, 'primary')).toEqual({
      type: 'group',
      id: 'primary',
      tabs: [],
      active: null,
    });
  });

  it('旧布局全为空组时收敛为一个空根组', async () => {
    installLayoutApi(() => ({
      root: {
        type: 'split',
        orientation: 'vertical',
        ratio: 0.5,
        children: [
          { type: 'group', id: 'primary', tabs: [], active: null },
          { type: 'group', id: 'secondary', tabs: [], active: null },
        ],
      },
      focus: 'secondary',
    }));
    await state().init(uuid);
    expect(groups()).toHaveLength(1);
    expect(groups()[0]!.tabs).toEqual([]);
    expect(state().focus).toBe('primary');
  });
});

describe('relocatePaths', () => {
  it('移动 Mac 目录只更新所属标签与固定状态，保留同前缀兄弟文件', () => {
    installLayoutApi(() => null);
    useWorkbenchLayout.setState({
      root: {
        type: 'group',
        id: 'primary',
        tabs: ['document:/repo/a/note.md', 'document:/repo/a\\sibling.md'],
        active: 'document:/repo/a/note.md',
        preview: 'document:/repo/a/note.md',
        pinned: ['document:/repo/a\\sibling.md'],
      },
    });
    state().relocatePaths('/repo/a', '/repo/b');
    expect(groups()[0]).toEqual({
      type: 'group',
      id: 'primary',
      tabs: ['document:/repo/b/note.md', 'document:/repo/a\\sibling.md'],
      active: 'document:/repo/b/note.md',
      preview: 'document:/repo/b/note.md',
      pinned: ['document:/repo/a\\sibling.md'],
    });
  });
});

describe('closeTab / closeTabs', () => {
  beforeEach(() => installLayoutApi(() => null));

  it('Terminal 的最后一处标签关闭才结束该终端进程，切换/分屏不结束', () => {
    const terminalId = '00000000-0000-4000-8000-000000000003';
    const closeTerminal = vi.fn(async (_id: string) => {});
    bridge.invoke.mockImplementation(async (channel: string, input: string) => {
      if (channel === 'terminal:close') await closeTerminal(input);
    });
    const tab = `terminal:${uuid}:${terminalId}` as const;
    state().openTab(tab);
    state().splitGroup('primary', 'vertical');
    const side = groups()[1]!;
    state().closeTab(tab, 'primary');
    expect(closeTerminal).not.toHaveBeenCalled();
    state().closeTab(tab, side.id);
    expect(closeTerminal).toHaveBeenCalledExactlyOnceWith(terminalId);
  });
});

describe('moveTab / moveTabToEdge', () => {
  beforeEach(() => installLayoutApi(() => null));

  it.each(tabKinds)('%s 标签可解析拖放、边缘分屏和跨组移动', (kind) => {
    const tab = `${kind}:a` as const;
    state().openTab('document:anchor');
    state().openTab(tab);
    const payload = parseTabDrag(encodeTabDrag({ tabId: tab, fromGroup: 'primary' }))!;
    expect(payload).toEqual({ tabId: tab, fromGroup: 'primary' });
    state().moveTabToEdge(payload.tabId, payload.fromGroup, 'primary', 'right');
    const side = groups()[1]!;
    expect(side.tabs).toEqual([tab]);
    state().moveTab(tab, side.id, 'primary');
    expect(groups()).toHaveLength(1);
    expect(groups()[0]!.tabs).toEqual(['document:anchor', tab]);
  });

  it('同组拖到相邻标签前后时使用移除前的插入位置', () => {
    for (const tab of ['document:a', 'document:b', 'document:c'] as const) state().openTab(tab);
    state().moveTab('document:a', 'primary', 'primary', 1);
    expect(groups()[0]!.tabs).toEqual(['document:a', 'document:b', 'document:c']);
    state().moveTab('document:a', 'primary', 'primary', 2);
    expect(groups()[0]!.tabs).toEqual(['document:b', 'document:a', 'document:c']);
    state().moveTab('document:c', 'primary', 'primary', 0);
    expect(groups()[0]!.tabs).toEqual(['document:c', 'document:b', 'document:a']);
  });

  it('拖入已满的组时保留原布局，避免保存无效布局', () => {
    state().openTab('document:source');
    state().splitGroup('primary', 'vertical', true);
    const side = state().focus;
    for (let index = 0; index < 30; index++) state().openTab(`document:${index}`, side);
    const root = state().root;
    state().moveTab('document:source', 'primary', side);
    expect(state().root).toBe(root);
  });

  it('跨组移动去重：目标组已有同 id 标签时合并为一个', () => {
    state().openTab('document:a');
    state().openTab('document:b');
    state().splitGroup('primary', 'vertical');
    const side = groups()[1]!;
    state().moveTab('document:b', 'primary', side.id, 0);
    expect(side.tabs).toEqual(['document:b']);
    expect(findGroup(state().root, 'primary')?.tabs).toEqual(['document:a']);
    expect(state().focus).toBe(side.id);
    expect(side.active).toBe('document:b');
  });

  it('边缘拖放在目标侧创建新组并移入（左缘 → 新组在前）', () => {
    state().openTab('document:a');
    state().openTab('document:b');
    state().moveTabToEdge('document:a', 'primary', 'primary', 'left');
    const root = state().root;
    expect(root.type).toBe('split');
    if (root.type !== 'split') return;
    expect(root.orientation).toBe('vertical');
    expect(root.children[0]).toMatchObject({ type: 'group', tabs: ['document:a'] });
    expect(root.children[1]).toMatchObject({ type: 'group', id: 'primary', tabs: ['document:b'] });
    expect(walkGroups(root).flatMap((g) => g.tabs)).toEqual(['document:a', 'document:b']);
  });

  it('移走最后一个标签时移除来源组，保留目标的内容与焦点', () => {
    state().openTab('document:a');
    state().splitGroup('primary', 'vertical');
    const side = groups()[1]!;
    state().moveTab('document:a', 'primary', side.id, 0);
    expect(groups()).toHaveLength(1);
    expect(state().root).toMatchObject({ id: side.id, tabs: ['document:a'] });
    expect(state().focus).toBe(side.id);
  });
});

describe('splitGroup / setRatio', () => {
  beforeEach(() => installLayoutApi(() => null));

  it('split 包裹目标组、复制活动标签、焦点落到新组', () => {
    state().openTab('document:a');
    state().splitGroup('primary', 'vertical');
    const root = state().root;
    expect(root.type).toBe('split');
    expect(splitDepth(root)).toBe(1);
    const side = groups()[1]!;
    expect(side.tabs).toEqual(['document:a']);
    expect(state().focus).toBe(side.id);
  });
});

describe('持久化', () => {
  it('切回项目时恢复组锁和使用顺序，待打开的文件落在最近用过的未锁定组', async () => {
    const { layout, save } = installLayoutApi(() => null);
    await state().init(uuid);
    state().openTab('chat:left');
    state().splitGroup('primary', 'vertical', true);
    state().openTab('chat:middle');
    const middle = state().focus;
    state().splitGroup(middle, 'vertical', true);
    state().openTab('chat:right');
    state().toggleGroupLock(state().focus);

    await state().init(null);
    const saved = save.mock.calls[0]![0].layout;
    layout.mockResolvedValueOnce(saved);
    state().reveal('document:a', uuid);
    await state().init(uuid);
    expect(state().focus).toBe(middle);
    expect(groups()).toMatchObject([
      { tabs: ['chat:left'] },
      { tabs: ['chat:middle', 'document:a'] },
      { locked: true, tabs: ['chat:right'] },
    ]);
  });

  it('变更防抖 800ms 合并为一次 layout:save（按当前项目键控）', async () => {
    const { save } = installLayoutApi(() => null);
    await state().init(uuid);
    state().openTab('document:z');
    state().openTab('document:w');
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(800);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({
      projectId: uuid,
      layout: {
        root: {
          type: 'group',
          id: 'primary',
          tabs: ['document:z', 'document:w'],
          active: 'document:w',
        },
        focus: 'primary',
      },
    });
  });

  it('800ms 去抖窗口内切换项目：init 冲刷在途保存并按旧项目键控', async () => {
    const other = '00000000-0000-4000-8000-000000000003';
    const { save } = installLayoutApi(() => null);
    await state().init(uuid);
    await vi.advanceTimersByTimeAsync(800); // init 自身的种子写回
    expect(save).toHaveBeenCalledTimes(1);
    state().openTab('document:z');
    await state().init(other);
    // 在途保存立即按旧项目落库；否则去抖结束后快照已是新项目状态，旧项目丢失该次变更。
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenNthCalledWith(2, {
      projectId: uuid,
      layout: {
        root: { type: 'group', id: 'primary', tabs: ['document:z'], active: 'document:z' },
        focus: 'primary',
      },
    });
    await vi.advanceTimersByTimeAsync(800);
    expect(save).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenNthCalledWith(3, {
      projectId: other,
      layout: {
        root: { type: 'group', id: 'primary', tabs: [], active: null },
        focus: 'primary',
      },
    });
  });
});

describe('togglePin / 固定区', () => {
  beforeEach(() => installLayoutApi(() => null));

  it('批量关闭跳过固定标签，固定标签只能显式逐个关闭', () => {
    for (const tab of ['document:a', 'document:b', 'document:c'] as const) state().openTab(tab);
    state().togglePin('document:a', 'primary');

    // 关闭右侧不受固定区保护语义影响：锚点右侧全是未固定标签时照常关闭。
    state().closeTabs('primary', 'right', 'document:a');
    expect(findGroup(state().root, 'primary')?.tabs).toEqual(['document:a']);

    state().openTab('document:b');
    state().togglePin('document:b', 'primary');
    state().openTab('document:c');
    state().closeTabs('primary', 'others', 'document:c');
    expect(findGroup(state().root, 'primary')?.tabs).toEqual([
      'document:a',
      'document:b',
      'document:c',
    ]);
    state().closeTabs('primary', 'all');
    expect(findGroup(state().root, 'primary')?.tabs).toEqual(['document:a', 'document:b']);
  });

  it('跨组移动保留固定状态（仿 VS Code），源组固定记录同步清理', () => {
    state().openTab('document:a');
    state().openTab('document:b');
    state().togglePin('document:a', 'primary');
    state().splitGroup('primary', 'vertical', true);
    const side = groups()[1]!;
    state().moveTab('document:a', 'primary', side.id);
    expect(findGroup(state().root, 'primary')?.tabs).toEqual(['document:b']);
    expect(findGroup(state().root, 'primary')?.pinned).toBeUndefined();
    expect(findGroup(state().root, side.id)?.tabs).toEqual(['document:a']);
    expect(findGroup(state().root, side.id)?.pinned).toEqual(['document:a']);
  });
});

function groupOf(id: string) {
  return { type: 'group', id, tabs: [], active: null };
}
