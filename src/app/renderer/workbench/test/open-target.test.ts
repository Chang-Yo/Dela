import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayoutNode } from '../../../../modules/workspace/contract';
import {
  countNodes,
  createDefaultLayout,
  findGroup,
  maxLayoutNodes,
  walkGroups,
} from '../layout-schema';
import { useWorkbenchLayout } from '../layout-store';
import { useBrowserStore } from '../../../../modules/browser/view';
import { openBrowserTab, openTarget } from '../open-target';

const project = '00000000-0000-4000-8000-000000000002';

function setLayout(projectId: string | null, root: LayoutNode = createDefaultLayout().root) {
  useWorkbenchLayout.setState({
    projectId,
    root,
    focus: walkGroups(root)[0]!.id,
    recentGroups: undefined,
    ready: true,
  });
}

const state = () => useWorkbenchLayout.getState();
const groups = () => walkGroups(state().root);
const primary = () => findGroup(state().root, 'primary')!;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each([project, null])('工作台 %s：文件统一预览', (projectId) => {
  beforeEach(() => setLayout(projectId));

  it('连续单击多个文件只占一个标签位，后一个替换前一个', () => {
    openTarget('document:a.ts');
    openTarget('document:b.ts');
    openTarget('document:c.pdf');
    expect(primary().tabs).toEqual(['document:c.pdf']);
    expect(primary().preview).toBe('document:c.pdf');
  });

  it('替换发生在预览标签原来的位置，不挪到末尾', () => {
    openTarget('chat:s1');
    openTarget('document:a.ts');
    openTarget('chat:s2');
    openTarget('document:b.ts');
    expect(primary().tabs).toEqual(['chat:s1', 'document:b.ts', 'chat:s2']);
  });

  it('保留（编辑/双击/拖动）后不再被替换，下一个文件另开预览', () => {
    openTarget('document:a.ts');
    state().keepTab('document:a.ts');
    openTarget('document:b.ts');
    expect(primary().tabs).toEqual(['document:a.ts', 'document:b.ts']);
    expect(primary().preview).toBe('document:b.ts');
    expect(primary().pinned).toBeUndefined();
    state().togglePin('document:b.ts', 'primary');
    expect(primary().pinned).toEqual(['document:b.ts']);
    expect(primary().preview).toBeUndefined();
    expect(primary().tabs).toEqual(['document:b.ts', 'document:a.ts']);
    state().togglePin('document:b.ts', 'primary');
    openTarget('document:c.ts');
    expect(primary().tabs).toEqual(['document:b.ts', 'document:a.ts', 'document:c.ts']);
  });

  it('导航打开遵守预览规则，显式保留后再打开文件不会替换它', () => {
    state().reveal('document:a', projectId);
    state().reveal('document:b', projectId, true);
    state().reveal('document:c', projectId);
    expect(primary().tabs).toEqual(['document:b', 'document:c']);
    expect(primary().preview).toBe('document:c');
  });

  it('再次单击已打开的常驻文件只聚焦，不降级为预览', () => {
    openTarget('document:a.ts');
    state().keepTab('document:a.ts');
    openTarget('document:b.ts');
    openTarget('document:a.ts');
    expect(primary().active).toBe('document:a.ts');
    expect(primary().preview).toBe('document:b.ts');
  });

  it('会话、终端、审阅始终常驻，也不会顶掉预览', () => {
    openTarget('document:a.ts');
    openTarget('chat:s1');
    openTarget('terminal:p:t1');
    expect(primary().tabs).toEqual(['document:a.ts', 'chat:s1', 'terminal:p:t1']);
    expect(primary().preview).toBe('document:a.ts');
  });
});

describe('落点：普通打开进焦点组，已打开就聚焦', () => {
  beforeEach(() => setLayout(project));

  it('已在别的组打开的会话去那里聚焦，不在焦点组再开一份', () => {
    openTarget('chat:s1');
    state().splitGroup('primary', 'vertical', true);
    const right = state().focus;
    openTarget('document:a.ts');
    openTarget('chat:s1');
    expect(state().focus).toBe('primary');
    expect(findGroup(state().root, right)!.tabs).toEqual(['document:a.ts']);
  });
});

describe('锁定标签组', () => {
  beforeEach(() => setLayout(project));

  it('锁定唯一组后向右新建组，切回已有标签和解锁后仍沿用预览规则', () => {
    openTarget('document:a');
    state().toggleGroupLock('primary');
    state().reveal('document:b', project);
    expect(groups()).toMatchObject([
      { locked: true, tabs: ['document:a'], preview: 'document:a' },
      { active: 'document:b', preview: 'document:b' },
    ]);
    expect(state().focus).toBe(groups()[1]!.id);

    openTarget('document:a');
    expect(state().focus).toBe('primary');
    state().toggleGroupLock('primary');
    openTarget('document:c');
    expect(primary().tabs).toEqual(['document:c']);
    expect(groups()[1]!.tabs).toEqual(['document:b']);
  });

  it('侧边组锁定时能切回已有文件，新文件在中间打开', () => {
    openTarget('chat:s1');
    openTarget('document:a', { aside: true });
    const right = state().focus;
    state().toggleGroupLock(right);
    state().focusGroup('primary');
    openTarget('document:a', { aside: true });
    expect(state().focus).toBe(right);

    state().focusGroup('primary');
    openTarget('document:b', { aside: true });
    expect(groups()).toMatchObject([
      { tabs: ['chat:s1'] },
      { preview: 'document:b' },
      { id: right, locked: true, tabs: ['document:a'] },
    ]);
  });

  it('空组也能保留给手动拖入的标签，显式指定目标组时允许打开', () => {
    state().toggleGroupLock('primary');
    openTarget('chat:s1');
    const right = state().focus;
    expect(groups()).toMatchObject([{ locked: true, tabs: [] }, { tabs: ['chat:s1'] }]);
    state().toggleGroupLock(right);
    state().moveTab('chat:s1', right, 'primary');
    state().openTab('document:a', 'primary');
    expect(groups()).toHaveLength(1);
    expect(primary()).toMatchObject({ locked: true, tabs: ['chat:s1', 'document:a'] });
  });

  it('同一文件在两组预览时，双击只保留当前组的副本', () => {
    openTarget('document:a');
    state().toggleGroupLock('primary');
    openTarget('document:a', { aside: true });
    state().reveal('document:a', project, true);
    openTarget('document:b');
    expect(primary().preview).toBe('document:a');
    expect(groups()[1]!.tabs).toEqual(['document:a', 'document:b']);
  });

  it('分栏已满且所有组都锁定时，保留原布局和各组的预览', () => {
    for (let count = 1; count <= maxLayoutNodes; count += 2) {
      openTarget(`document:${count}`);
      state().toggleGroupLock(state().focus);
    }
    const root = state().root;
    expect(countNodes(root)).toBe(maxLayoutNodes);
    openTarget('document:next');
    openTarget('document:side', { aside: true });
    expect(state().root).toBe(root);
  });
});

describe('aside：放到焦点组右侧', () => {
  beforeEach(() => setLayout(project));

  it('聊天链接在同一项目右侧打开，保留两个对话并复用已有分栏', () => {
    const navigate = vi.spyOn(useBrowserStore.getState(), 'navigate').mockImplementation(() => {});
    openTarget('chat:s1');
    openTarget('chat:s2', { aside: true });
    state().focusGroup('primary');
    const url = 'https://example.org/course?week=3#homework';
    openBrowserTab(url, { aside: true });
    const tab = groups()[1]!.active;
    expect(tab).toMatch(new RegExp(`^browser:${project}:`));
    expect(groups()).toMatchObject([
      { active: 'chat:s1', tabs: ['chat:s1'] },
      { active: tab, tabs: ['chat:s2', tab] },
    ]);
    expect(navigate).toHaveBeenCalledExactlyOnceWith(tab, url);
  });

  it('单组时向右分出空新组', () => {
    openTarget('chat:s1');
    openTarget('review:x', { aside: true });
    expect(groups()).toHaveLength(2);
    expect(groups()[1]!.tabs).toEqual(['review:x']);
    expect(state().focus).toBe(groups()[1]!.id);
  });

  it('焦点组右边已有组时进那个组，不再分屏；跟焦点走，不是固定进最右组', () => {
    openTarget('chat:s1');
    state().splitGroup('primary', 'vertical', true);
    openTarget('chat:s2');
    state().splitGroup(state().focus, 'vertical', true);
    openTarget('chat:s3');
    const [left, middle, right] = groups().map((group) => group.id);
    state().focusGroup(left!);
    openTarget('document:a.ts', { aside: true });
    expect(groups()).toHaveLength(3);
    expect(findGroup(state().root, middle!)!.tabs).toContain('document:a.ts');
    expect(findGroup(state().root, right!)!.tabs).toEqual(['chat:s3']);
  });
});
