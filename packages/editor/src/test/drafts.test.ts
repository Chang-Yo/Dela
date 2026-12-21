import { expect, it, vi } from 'vitest';
import { createDocumentDrafts, hasUnsavedText } from '../drafts';

const key = 'notes.md';
function sample() {
  let disk = { title: key, format: 'markdown' as const, text: '实验', revision: '1' };
  const files = {
    read: async () => ({ ...disk }),
    saveNote: vi.fn(async ({ revision, text }: { revision: string; text: string }) => {
      if (disk.revision !== revision) throw new Error('文件已修改');
      disk = { ...disk, text, revision: String(Number(revision) + 1) };
      return disk.revision;
    }),
  };
  return { files, store: createDocumentDrafts(files) };
}

it('关闭会先保存，重建编辑器能从宿主重新读出内容', async () => {
  const { files, store } = sample();
  const editor = store.getState();
  await editor.load(key);
  editor.edit(key, '第一版');
  expect(await editor.close(key)).toBe(true);
  expect(files.saveNote).toHaveBeenCalledExactlyOnceWith({
    id: key,
    text: '第一版',
    revision: '1',
  });
  expect(store.getState().drafts[key]).toBeUndefined();
  const reopened = createDocumentDrafts(files);
  await reopened.getState().load(key);
  expect(reopened.getState().drafts[key]?.text).toBe('第一版');
});

it('查看外部版本和尝试关页都保留未保存草稿，只有明确放弃才重新加载', async () => {
  const { files, store } = sample();
  const editor = store.getState();
  await editor.load(key);
  editor.edit(key, '自己的草稿');
  await files.saveNote({ revision: '1', text: '服务器第二版' });
  expect(await editor.close(key)).toBe(false);
  await editor.load(key, 'refresh');
  expect((await editor.readVersion(key)).text).toBe('服务器第二版');
  const draft = store.getState().drafts[key]!;
  expect(draft).toMatchObject({
    text: '自己的草稿',
    error: '文件已修改',
    content: { revision: '1' },
  });
  expect(hasUnsavedText(draft)).toBe(true);
  await editor.load(key, 'discard');
  expect(store.getState().drafts[key]).toMatchObject({
    text: '服务器第二版',
    error: null,
    content: { revision: '2' },
  });
});
