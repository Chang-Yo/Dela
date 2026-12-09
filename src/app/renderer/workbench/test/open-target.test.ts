import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayoutNode } from '../../../../modules/workspace/contract';
import { createDefaultLayout, findGroup, walkGroups } from '../layout-schema';
import { useWorkbenchLayout } from '../layout-store';
import { openTarget } from '../open-target';

const project = '00000000-0000-4000-8000-000000000002';

function setLayout(projectId: string | null, root: LayoutNode = createDefaultLayout().root) {
  useWorkbenchLayout.setState({
    projectId,
    root,
    focus: walkGroups(root)[0]!.id,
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
    openTarget('terminal:p');
    expect(primary().tabs).toEqual(['document:a.ts', 'chat:s1', 'terminal:p']);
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

describe('aside：放到焦点组右侧', () => {
  beforeEach(() => setLayout(project));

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
