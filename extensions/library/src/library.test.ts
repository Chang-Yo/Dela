import { describe, expect, it, vi } from 'vitest';
import { createLibrary, type LibrarySource } from './index';
import { mergeReferences } from './personal';
const ref = (key: string, title: string) => ({ key, title });

describe('mergeReferences', () => {
  it('并入课件候选：title 冲突时工作区文件优先', () => {
    const local = [ref('E:/repo/笔记.md', '笔记.md')];
    expect(
      mergeReferences(local, [
        { path: 'C:/courses/软件工程/files/lec1.pdf', title: '软件工程/files/lec1.pdf' },
        { path: 'E:/repo/笔记.md', title: '笔记.md' },
      ]),
    ).toEqual([
      ref('E:/repo/笔记.md', '笔记.md'),
      ref('C:/courses/软件工程/files/lec1.pdf', '软件工程/files/lec1.pdf'),
    ]);
  });

  it('本地候选为空时课件就是全部候选；课件清单为空则不新增', () => {
    expect(mergeReferences([], [{ path: 'C:/a.pdf', title: '课/a.pdf' }])).toEqual([
      ref('C:/a.pdf', '课/a.pdf'),
    ]);
    const local = [ref('E:/repo/笔记.md', '笔记.md')];
    expect(mergeReferences(local, [])).toEqual([ref('E:/repo/笔记.md', '笔记.md')]);
  });
});

it('重复装配同一来源只提供一份候选，停用后保留项目里的普通副本', async () => {
  const copy = {
    id: 'copy',
    name: 'lec1.pdf',
    parentId: 'project',
    kind: 'file',
    updatedAt: 'now',
  } as const;
  const source: LibrarySource = {
    prefix: 'course:',
    Section: () => null,
    read: vi.fn(),
    exportToProject: vi.fn(async () => copy),
    references: { queryKey: ['files'], queryFn: async () => [] },
  };
  const active = createLibrary([source, source]);
  expect(active.references).toHaveLength(1);
  const id = 'course:1';
  expect(await active.of(id)?.exportToProject(id, 'project')).toBe(copy);
  expect(createLibrary([]).of(id)).toBeUndefined();
  expect(createLibrary([source]).references).toHaveLength(1);
  expect(() => createLibrary([source, { ...source }])).toThrow('前缀重复');
});
