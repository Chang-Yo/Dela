import { describe, expect, it } from 'vitest';
import { TEXT_FILE_MAX_BYTES } from '@dela-agent/platform/protocol/files';
import { relocateWorkspacePath, workspaceContract } from '../contract';

it('正文与图片保存接受远端文件身份', () => {
  const id = 'a1111111-1111-4111-8111-111111111111:/project/note.md';
  expect(
    workspaceContract.procedures.saveNote.input.safeParse({
      id,
      text: 'draft',
      revision: 'a'.repeat(64),
    }).success,
  ).toBe(true);
  expect(
    workspaceContract.procedures.saveNoteImage.input.safeParse({
      id,
      name: 'image.png',
      bytes: new Uint8Array([1]),
    }).success,
  ).toBe(true);
});

it('正文保存允许传入编辑器能完整打开的最大 ASCII 文件', () => {
  const id = 'a1111111-1111-4111-8111-111111111111:/project/note.md';
  const parse = (length: number) =>
    workspaceContract.procedures.saveNote.input.safeParse({
      id,
      text: 'a'.repeat(length),
      revision: 'a'.repeat(64),
    }).success;
  expect(parse(TEXT_FILE_MAX_BYTES)).toBe(true);
  expect(parse(TEXT_FILE_MAX_BYTES + 1)).toBe(false);
});

describe('relocateWorkspacePath', () => {
  it('移动 POSIX 子树时保留文件名中的反斜杠，不改同前缀的兄弟文件', () => {
    expect(relocateWorkspacePath('/repo/a/note\\draft.md', '/repo/a', '/repo/b')).toBe(
      '/repo/b/note\\draft.md',
    );
    for (const path of ['/repo/a\\note.md', '/repo/ab/note.md', '/repo/A/note.md'])
      expect(relocateWorkspacePath(path, '/repo/a', '/repo/b')).toBe(path);
  });

  it.each(['C:/repo/a', 'C:\\repo\\a', '\\\\server\\share\\a'])(
    'Windows 路径 %s 保留原有两种分隔符匹配',
    (from) => {
      const to = `${from}-renamed`;
      expect(relocateWorkspacePath(from, from, to)).toBe(to);
      for (const separator of ['/', '\\']) {
        const suffix = `${separator}notes${separator}draft.md`;
        expect(relocateWorkspacePath(`${from}${suffix}`, from, to)).toBe(`${to}${suffix}`);
      }
      expect(relocateWorkspacePath(`${from}-other/file.md`, from, to)).toBe(
        `${from}-other/file.md`,
      );
    },
  );

  it('POSIX 文件名本身含反斜杠时仍可精确重命名', () => {
    expect(relocateWorkspacePath('/repo/a\\note.md', '/repo/a\\note.md', '/repo/b.md')).toBe(
      '/repo/b.md',
    );
  });
});
