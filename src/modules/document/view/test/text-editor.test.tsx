// @vitest-environment jsdom
// 编辑器只回传用户改动的字节：换行符跟随文件，CRLF 文件改一处不会整篇变成 LF。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { acceptCompletion, startCompletion } from '@codemirror/autocomplete';
import { language } from '@codemirror/language';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { SearchQuery } from '@codemirror/search';
import { history, undo } from '@codemirror/commands';
import { documentSearch, findInEditor } from '../editor-find';
import { TextEditor, lineSeparatorOf, markdownImageInsert } from '../TextEditor';

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('lineSeparatorOf', () => {
  it('按第一个换行判定', () => {
    expect(lineSeparatorOf('a\r\nb\nc')).toBe('\r\n');
    expect(lineSeparatorOf('a\nb\r\nc')).toBe('\n');
    expect(lineSeparatorOf('单行')).toBe('\n');
    expect(lineSeparatorOf('\nb')).toBe('\n');
  });
});

describe('TextEditor', () => {
  it('大文件首次用输入法确认中文后，草稿与编辑器保留同一份新内容', async () => {
    const value = 'a\r\n'.repeat(34_000);
    const onChange = vi.fn();
    await act(async () =>
      root.render(
        <TextEditor
          value={value}
          filename="笔记.txt"
          onChange={onChange}
          onSave={() => {}}
          onScroll={() => {}}
        />,
      ),
    );
    const view = EditorView.findFromDOM(container.querySelector('[role="textbox"]')!)!;
    await act(async () => {
      view.contentDOM.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      view.dispatch({ changes: { from: 0, insert: '中文' } });
      view.contentDOM.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(view.state.sliceDoc().startsWith('中文')).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith('中文' + value);
  });

  it('按查询逐个跳转，正则替换保留换行符，全部替换可一次撤销', () => {
    const original = 'p1 p2\r\np3 p4';
    const report = vi.fn();
    const view = new EditorView({
      parent: container,
      doc: original,
      extensions: [
        history(),
        EditorState.lineSeparator.of(lineSeparatorOf(original)),
        documentSearch.of([]),
      ],
    });
    try {
      const query = new SearchQuery({ search: 'p(\\d)', regexp: true });
      const find = findInEditor(view, query, report);
      expect(report).toHaveBeenLastCalledWith({ current: 1, total: 4 });
      find.step(true);
      expect(report).toHaveBeenLastCalledWith({ current: 4, total: 4 });
      find.replace('page $1', false);
      expect(view.state.sliceDoc()).toBe('p1 p2\r\np3 page 4');
      find.replace('page $1', true);
      expect(view.state.sliceDoc()).toBe('page 1 page 2\r\npage 3 page 4');
      expect(report).toHaveBeenLastCalledWith({ current: 0, total: 0 });
      undo(view);
      expect(view.state.sliceDoc()).toBe('p1 p2\r\np3 page 4');
      find.close();
    } finally {
      view.destroy();
    }
  });

  it.each([
    ['example.py', 'pri', 'print'],
    ['example.ts', 'fo', 'for'],
    ['example.rs', 'let scoreCount = 5;\nsco', 'let scoreCount = 5;\nscoreCount'],
  ])('%s 按语言和文件内容补全当前单词', async (filename, value, expected) => {
    await act(async () =>
      root.render(
        <TextEditor
          value={value}
          filename={filename}
          onChange={() => {}}
          onSave={() => {}}
          onScroll={() => {}}
        />,
      ),
    );
    const view = EditorView.findFromDOM(container.querySelector('[role="textbox"]')!)!;
    await act(async () => {
      view.dispatch({ selection: { anchor: view.state.doc.length } });
      await vi.waitFor(() => expect(startCompletion(view)).toBe(true));
      await vi.waitFor(() => expect(acceptCompletion(view)).toBe(true));
    });
    expect(view.state.sliceDoc()).toBe(expected);
  });

  it('外部修改使文件超过高亮阈值时，载入新正文前就停用解析，缩小后恢复', async () => {
    const parsed = vi.fn();
    const listener = EditorView.updateListener.of((update) => {
      if (update.docChanged) parsed(update.state.facet(language) !== null);
    });
    const render = (value: string, disableHighlighting: boolean) =>
      act(async () =>
        root.render(
          <TextEditor
            value={value}
            filename="a.md"
            disableHighlighting={disableHighlighting}
            extensions={[listener]}
            onChange={() => {}}
            onSave={() => {}}
            onScroll={() => {}}
          />,
        ),
      );
    await render('原文', false);
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-editor')!)!;
    expect(view.state.facet(language)).not.toBeNull();
    await render('外部写入的大文件', true);
    expect(parsed).toHaveBeenCalledExactlyOnceWith(false);
    expect(view.state.facet(language)).toBeNull();
    await render('缩小', false);
    expect(view.state.facet(language)).not.toBeNull();
  });

  it('外部改写 CRLF 文件的中间行并追加内容后，继续输入只改动指定位置', async () => {
    const onChange = vi.fn();
    const render = (value: string) =>
      act(async () =>
        root.render(
          <TextEditor
            value={value}
            filename="a.md"
            onChange={onChange}
            onSave={() => {}}
            onScroll={() => {}}
          />,
        ),
      );
    await render('a\r\nbcd\r\nend');
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!;
    await render('a\r\nXcd\r\nend');
    expect(view.state.sliceDoc()).toBe('a\r\nXcd\r\nend');
    await render('a\r\nXcd\r\nend\r\nlast');
    expect(onChange).not.toHaveBeenCalled();
    await act(async () =>
      view.dispatch({ changes: { from: view.state.doc.line(2).to, insert: '!' } }),
    );
    expect(onChange).toHaveBeenCalledExactlyOnceWith('a\r\nXcd!\r\nend\r\nlast');
  });

  it.each([
    ['CRLF', '第一行\r\n第二行\r\n', '第一行\r\n第二行!\r\n'],
    ['LF', '第一行\n第二行\n', '第一行\n第二行!\n'],
  ])('%s 文件编辑一处后回传的正文只差这一处', async (_label, original, expected) => {
    const onChange = vi.fn();
    await act(async () =>
      root.render(
        <TextEditor
          value={original}
          filename="a.txt"
          onChange={onChange}
          onSave={() => {}}
          onScroll={() => {}}
        />,
      ),
    );
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!;
    expect(view.state.sliceDoc()).toBe(original);
    // 编辑器内的位置不计 \r：在第二行行尾插入。
    const at = view.state.doc.line(2).to;
    await act(async () => view.dispatch({ changes: { from: at, insert: '!' } }));
    expect(onChange).toHaveBeenLastCalledWith(expected);
  });
});

it('粘贴图片：落盘后在光标处插入相对路径引用，其余正文不动', async () => {
  const save = vi.fn(async () => 'assets/截图 1.png');
  const state = EditorState.create({
    doc: '前\n后',
    selection: EditorSelection.cursor(2),
    extensions: [markdownImageInsert(save, () => {})],
  });
  const view = new EditorView({ state, parent: document.body });
  const file = new File([new Uint8Array([1])], '截图 1.png', { type: 'image/png' });
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { files: [file] } });
  view.contentDOM.dispatchEvent(event);
  await vi.waitFor(() => expect(view!.state.sliceDoc()).toContain('!['));
  expect(save).toHaveBeenCalledWith(file);
  expect(event.defaultPrevented).toBe(true);
  expect(view.state.sliceDoc()).toBe('前\n![截图 1.png](assets/%E6%88%AA%E5%9B%BE%201.png)后');
  view.destroy();
});

it('图片上传期间继续输入，引用跟随插入位置且失败不插入链接', async () => {
  const upload = Promise.withResolvers<string>();
  const onError = vi.fn();
  const save = vi.fn(() => upload.promise);
  const view = new EditorView({
    state: EditorState.create({
      doc: '前后',
      selection: EditorSelection.cursor(1),
      extensions: [markdownImageInsert(save, onError)],
    }),
    parent: document.body,
  });
  const paste = () => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { files: [new File(['original'], 'x.jpg', { type: 'image/jpeg' })] },
    });
    view.contentDOM.dispatchEvent(event);
  };
  paste();
  view.dispatch({ changes: { from: 0, insert: '新' } });
  upload.resolve('image.jpg');
  await vi.waitFor(() => expect(view.state.sliceDoc()).toBe('新前![x.jpg](image.jpg)后'));
  save.mockRejectedValueOnce(new Error('断线'));
  paste();
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  expect(view.state.sliceDoc()).toBe('新前![x.jpg](image.jpg)后');
  view.destroy();
});
