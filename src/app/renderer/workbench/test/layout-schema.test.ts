import { describe, expect, it } from 'vitest';
import type { GroupNode, LayoutNode } from '../../../../modules/workspace/contract';
import {
  countNodes,
  createDefaultLayout,
  parseWorkbenchLayout,
} from '@dela-agent/workbench/layout-schema';

const group = (id: string, tabs: string[] = [], active: string | null = null): GroupNode => ({
  type: 'group',
  id,
  tabs: tabs as GroupNode['tabs'],
  active: active as GroupNode['active'],
});
const split = (children: LayoutNode[], ratio = 0.5): LayoutNode => ({
  type: 'split',
  orientation: 'vertical',
  ratio,
  children,
});

describe('布局 schema 校验', () => {
  it('接受合法布局', () => {
    const layout = createDefaultLayout();
    expect(parseWorkbenchLayout(layout)).toEqual(layout);
  });

  it('旧版保存的布局仍恢复所有分组、焦点和固定标签', () => {
    const root = split([
      { ...group('a', ['document:1'], 'document:1'), pinned: ['document:1'] },
      group('b', ['chat:2'], 'chat:2'),
    ]);
    expect(parseWorkbenchLayout({ root, focus: 'b', maximized: 'b' })).toEqual({
      root,
      focus: 'b',
    });
  });

  it('拒绝组内重复标签', () => {
    const layout = { root: group('a', ['document:1', 'document:1']), focus: 'a' };
    expect(parseWorkbenchLayout(layout)).toBeNull();
  });

  it('拒绝非法 TabId 与越界 ratio', () => {
    expect(parseWorkbenchLayout({ root: group('a', ['unknown:1']), focus: 'a' })).toBeNull();
    expect(parseWorkbenchLayout({ root: group('a', ['document:']), focus: 'a' })).toBeNull();
    expect(
      parseWorkbenchLayout({
        root: split([group('a'), group('b')], 0.01),
        focus: 'a',
      }),
    ).toBeNull();
    expect(
      parseWorkbenchLayout({
        root: split([group('a'), group('b')], 0.99),
        focus: 'a',
      }),
    ).toBeNull();
  });

  it('拒绝活动标签不在组内', () => {
    const layout = { root: group('a', ['document:1'], 'document:2'), focus: 'a' };
    expect(parseWorkbenchLayout(layout)).toBeNull();
  });

  it('拒绝焦点指向不存在的组', () => {
    const root = group('a');
    expect(parseWorkbenchLayout({ root, focus: 'missing' })).toBeNull();
  });

  it('拒绝超过节点数上限的树', () => {
    let deep: LayoutNode = group('leaf');
    for (let i = 0; i < 16; i += 1) deep = split([deep, group(`sib${i}`)]);
    expect(countNodes(deep)).toBeGreaterThan(31);
    expect(parseWorkbenchLayout({ root: deep, focus: 'leaf' })).toBeNull();
  });

  it('接受 pinned 字段并在载入时归一：排序、去重、过滤失效引用', () => {
    const parsed = parseWorkbenchLayout({
      root: {
        type: 'group',
        id: 'a',
        tabs: ['document:b', 'document:a', 'document:c'],
        active: 'document:c',
        pinned: ['document:a', 'document:gone', 'document:a'],
      },
      focus: 'a',
    });
    expect(parsed?.root).toEqual({
      type: 'group',
      id: 'a',
      tabs: ['document:a', 'document:b', 'document:c'],
      active: 'document:c',
      pinned: ['document:a'],
    });
  });

  it('丢弃没有独立终端 id 的旧版 terminal 标签并把活动标签落到剩余项', () => {
    expect(
      parseWorkbenchLayout({
        root: group('a', ['terminal:project', 'document:1'], 'terminal:project'),
        focus: 'a',
      })?.root,
    ).toEqual(group('a', ['document:1'], 'document:1'));
    expect(
      parseWorkbenchLayout({
        root: group('a', ['terminal:project'], 'terminal:project'),
        focus: 'a',
      })?.root,
    ).toEqual(group('a', [], null));
  });
});
