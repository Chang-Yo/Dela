// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { notesBetween, parseReleaseNotes, readPendingReleaseNotes } from '../notes';
import { hasPendingReleaseNotes, lastSeenKey, markReleaseNotesSeen } from '../pending';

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
  expect(hasPendingReleaseNotes('1.0.4')).toBe(false);
  expect(localStorage.getItem(lastSeenKey)).toBe('1.0.4');
  expect(hasPendingReleaseNotes('1.0.4')).toBe(false);
});

it.each(['3.4.1', '3.4.2'])('从 %s 逐版升级只显示新增演示，同一版本不重复展示', (version) => {
  markReleaseNotesSeen(version);
  expect(readPendingReleaseNotes('3.4.3')?.highlights).toHaveLength(3);
  markReleaseNotesSeen('3.4.3');
  const release = readPendingReleaseNotes('3.4.4');
  expect(release?.highlights.map((item) => item.afterVersion)).toEqual(['3.4.3', '3.4.3']);
  markReleaseNotesSeen('3.4.4');
  expect(readPendingReleaseNotes('3.4.4')).toBeNull();
  expect(readPendingReleaseNotes('3.4.5')?.highlights.map((item) => item.afterVersion)).toEqual([
    '3.4.4',
  ]);
  markReleaseNotesSeen('3.4.5');
  expect(readPendingReleaseNotes('3.4.6')?.highlights).toEqual([]);
});

it('跨版本升级优先展示最新的三个演示，回退版本后不重复展示', () => {
  markReleaseNotesSeen('3.4.2');
  const release = readPendingReleaseNotes('3.4.5');
  expect(release?.notes.map((note) => note.version)).toEqual(['3.4.5', '3.4.4', '3.4.3']);
  expect(release?.highlights.map((item) => item.afterVersion)).toEqual(['3.4.4', '3.4.3', '3.4.3']);
  markReleaseNotesSeen('3.4.5');
  expect(readPendingReleaseNotes('3.4.2')).toBeNull();
  expect(readPendingReleaseNotes('3.4.4')).toBeNull();
});

it.each([
  ['3.4.7', '3.5.0', 3],
  ['3.5.0', '3.5.1', 2],
  ['3.5.2', '3.6.0', 1],
  ['3.6.0', '3.7.0', 2],
  ['3.7.0', '3.7.1', 0],
  ['3.7.1', '3.7.2', 2],
] as const)('从 %s 升级到 %s 时每个新演示都有独立视频和封面', (previous, current, count) => {
  markReleaseNotesSeen(previous);
  const release = readPendingReleaseNotes(current);
  expect(release?.highlights.map((item) => item.afterVersion)).toEqual(Array(count).fill(previous));
  expect(new Set(release?.highlights.map((item) => item.video).filter(Boolean)).size).toBe(count);
  expect(new Set(release?.highlights.map((item) => item.image).filter(Boolean)).size).toBe(count);
  markReleaseNotesSeen(current);
  expect(readPendingReleaseNotes(current)).toBeNull();
});
