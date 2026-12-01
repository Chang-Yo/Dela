// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NoteTab } from '../NoteTab';
import { NoteDraftSourceProvider, type NoteDraftSource } from '../draft-source';
import { useNoteDrafts } from '../drafts';

vi.mock('../MarkdownEditor', () => ({
  MarkdownEditor: ({ value }: { value: string }) => <textarea readOnly value={value} />,
}));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  useNoteDrafts.setState({
    drafts: {
      note: {
        content: { title: 'note.md', format: 'markdown', text: '正文', revision: 'r1' },
        text: '正文',
        saved: '正文',
        saving: false,
        error: null,
      },
    },
    refcounts: {},
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  useNoteDrafts.setState({ drafts: {}, refcounts: {} });
});

it('外壳操作变化不释放或重新获取正在显示的文档，窗口刷新与关闭仍然有效', async () => {
  const store = useNoteDrafts.getState();
  const source: NoteDraftSource = {
    acquire: vi.fn(store.acquire),
    release: vi.fn(store.release),
    edit: store.edit,
    save: store.save,
    resolveImage: (_id, src) => src,
  };
  const render = (saveAsNewNote: NonNullable<NoteDraftSource['saveAsNewNote']>) =>
    act(async () => {
      root.render(
        <NoteDraftSourceProvider source={{ ...source, saveAsNewNote }}>
          <NoteTab tabId="note:note" groupId="right" />
        </NoteDraftSourceProvider>,
      );
    });

  await render(() => {});
  const editor = container.querySelector('textarea');
  expect(editor?.value).toBe('正文');

  await render(() => {});
  expect(source.acquire).toHaveBeenCalledExactlyOnceWith('note');
  expect(source.release).not.toHaveBeenCalled();
  expect(container.querySelector('textarea')).toBe(editor);

  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(source.acquire).toHaveBeenCalledTimes(2);
  expect(source.acquire).toHaveBeenLastCalledWith('note', true);

  await act(async () => root.render(null));
  expect(source.release).toHaveBeenCalledExactlyOnceWith('note');
  expect(useNoteDrafts.getState().drafts.note).toBeUndefined();
});
