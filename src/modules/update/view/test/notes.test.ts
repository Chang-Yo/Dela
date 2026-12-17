// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { notesBetween, parseReleaseNotes, takePendingReleaseNotes } from '../notes';

vi.mock('../../../../../CHANGELOG.md?raw', () => ({
  default: `## 3.5.0 - 2026-12-19
- 对话历史刻度、文档内查找和打开本地文件
## 3.4.6 - 2026-12-18
- 后续修复
## 3.4.5 - 2026-12-15
- 提交反馈建议
## 3.4.4 - 2026-12-14
- 编辑器与 Markdown 任务
## 3.4.3 - 2026-12-14
- 首次发布轮播
## 3.4.2 - 2026-12-13
- 旧版本
`,
}));

const sample = `# Changelog

约定说明不是版本分节。

## Unreleased

- 未发布的不显示

## 1.2.0 - 2026-11-02

- 第二条条目
- 第三条条目

## 1.1.0 - 2026-11-01

## 1.0.5 - 2026-10-20

- 第一条条目
`;

beforeEach(() => localStorage.clear());

it('只收已发布版本，未发布与无条目版本跳过', () => {
  expect(parseReleaseNotes(sample)).toEqual([
    { version: '1.2.0', date: '2026-11-02', items: ['第二条条目', '第三条条目'] },
    { version: '1.0.5', date: '2026-10-20', items: ['第一条条目'] },
  ]);
});

it('跨版本升级合并 (lastSeen, current] 区间，新版本在前', () => {
  const notes = parseReleaseNotes(sample);
  expect(notesBetween(notes, '1.0.4', '1.2.0').map((note) => note.version)).toEqual([
    '1.2.0',
    '1.0.5',
  ]);
  expect(notesBetween(notes, '1.2.0', '1.2.0')).toEqual([]);
  expect(notesBetween(notes, '1.0.5', '1.10.0').map((note) => note.version)).toEqual(['1.2.0']);
});

it('首次安装只记录版本不弹，同版本再次启动也不弹', () => {
  expect(takePendingReleaseNotes('1.0.4')).toBeNull();
  expect(localStorage.getItem('dela.release-notes.last-seen')).toBe('1.0.4');
  expect(takePendingReleaseNotes('1.0.4')).toBeNull();
});

it.each(['3.4.1', '3.4.2'])('从 %s 逐版升级只显示新增演示，同一版本不重复展示', (version) => {
  takePendingReleaseNotes(version);
  expect(takePendingReleaseNotes('3.4.3')?.highlights).toHaveLength(3);
  const release = takePendingReleaseNotes('3.4.4');
  expect(release?.highlights.map((item) => item.afterVersion)).toEqual(['3.4.3', '3.4.3']);
  expect(takePendingReleaseNotes('3.4.4')).toBeNull();
  expect(takePendingReleaseNotes('3.4.5')?.highlights.map((item) => item.afterVersion)).toEqual([
    '3.4.4',
  ]);
  expect(takePendingReleaseNotes('3.4.6')?.highlights).toEqual([]);
});

it('跨版本升级优先展示最新的三个演示，回退版本后不重复展示', () => {
  takePendingReleaseNotes('3.4.2');
  const release = takePendingReleaseNotes('3.4.5');
  expect(release?.notes.map((note) => note.version)).toEqual(['3.4.5', '3.4.4', '3.4.3']);
  expect(release?.highlights.map((item) => item.afterVersion)).toEqual(['3.4.4', '3.4.3', '3.4.3']);
  expect(takePendingReleaseNotes('3.4.2')).toBeNull();
  expect(takePendingReleaseNotes('3.4.4')).toBeNull();
});

it('从 3.4.7 升级到 3.5.0 显示三个新演示，每个都有独立视频和封面', () => {
  takePendingReleaseNotes('3.4.7');
  const release = takePendingReleaseNotes('3.5.0');
  expect(release?.highlights.map((item) => item.afterVersion)).toEqual(['3.4.7', '3.4.7', '3.4.7']);
  expect(new Set(release?.highlights.map((item) => item.video).filter(Boolean)).size).toBe(3);
  expect(new Set(release?.highlights.map((item) => item.image).filter(Boolean)).size).toBe(3);
});
