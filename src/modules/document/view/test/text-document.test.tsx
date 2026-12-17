// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultKeybindings, matchShortcut } from '../../../settings/contract';
import { TextDocument } from '../TextDocument';
import { ContentLoaderProvider, type ContentLoader } from '../loader';
import { useDocumentDrafts } from '../drafts';
import { useDocumentViews } from '../view-memory';

vi.mock('../TextEditor', () => ({
  markdownImageInsert: () => [],
  TextEditor: ({
    value,
    readOnly,
    initialScroll,
  }: {
    value: string;
    readOnly: boolean;
    initialScroll?: (scroller: HTMLTextAreaElement) => number;
  }) => (
    <textarea
      readOnly={readOnly}
      value={value}
      onChange={() => {}}
      ref={(element) => {
        if (element && initialScroll) element.scrollTop = initialScroll(element);
      }}
    />
  ),
}));

let root: Root;
let container: HTMLDivElement;
const loadDraft = useDocumentDrafts.getState().load;
const loader: ContentLoader = {
  loadDocument: vi.fn(),
  openLink: vi.fn(),
  navigate: vi.fn(),
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  useDocumentViews.setState({
    views: { 'document:note:right': { mode: 'source' } },
  });
  useDocumentDrafts.setState({
    load: loadDraft,
    drafts: {
      note: {
        content: { title: 'note.md', format: 'markdown', text: '正文', revision: 'r1' },
        text: '正文',
        saving: false,
        error: null,
      },
    },
    openKeys: [],
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  useDocumentDrafts.setState({ drafts: {}, openKeys: [], load: loadDraft });
});

it('外壳操作变化不重新读取，隐藏页面保留草稿，窗口聚焦只刷新已保存内容', async () => {
  const load = vi.fn(loadDraft);
  useDocumentDrafts.setState({ load });
  const render = (saveAsNewFile: NonNullable<ContentLoader['saveAsNewFile']>) =>
    act(async () => {
      root.render(
        <ContentLoaderProvider loader={{ ...loader, saveAsNewFile }}>
          <TextDocument entryId="note" groupId="right" />
        </ContentLoaderProvider>,
      );
    });

  await render(() => {});
  const editor = container.querySelector('textarea');
  expect(editor?.value).toBe('正文');

  await render(() => {});
  expect(load).toHaveBeenCalledExactlyOnceWith('note', 'open', undefined);
  expect(container.querySelector('textarea')).toBe(editor);

  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(load).toHaveBeenCalledTimes(2);
  expect(load).toHaveBeenLastCalledWith('note', 'refresh');

  await act(async () => {
    useDocumentDrafts.setState((state) => ({
      drafts: { note: { ...state.drafts.note!, text: '尚未保存的修改' } },
    }));
    window.dispatchEvent(new Event('focus'));
  });
  expect(load).toHaveBeenCalledTimes(2);
  await act(async () => {
    useDocumentDrafts.setState((state) => ({
      drafts: {
        note: {
          ...state.drafts.note!,
          content: { ...state.drafts.note!.content, text: '尚未保存的修改' },
        },
      },
    }));
  });

  await act(async () => root.render(null));
  expect(useDocumentDrafts.getState().drafts.note?.text).toBe('尚未保存的修改');
  await render(() => {});
  expect(container.querySelector('textarea')?.value).toBe('尚未保存的修改');
});

it.each([false, true])('文本默认只读，切换复用同一编辑器（文件只读：%s）', async (readOnly) => {
  useDocumentViews.setState({ views: {} });
  const store = useDocumentDrafts.getState();
  useDocumentDrafts.setState({
    drafts: {
      note: {
        ...store.drafts.note!,
        content: { title: 'note.txt', format: 'text', readOnly },
      },
    },
  });
  await act(async () => {
    root.render(
      <ContentLoaderProvider loader={loader}>
        <TextDocument entryId="note" groupId="right" />
      </ContentLoaderProvider>,
    );
  });
  const editor = container.querySelector('textarea')!;
  expect(editor.readOnly).toBe(true);
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[aria-label="切换到代码"]')!.click();
  });
  expect(container.querySelector('textarea')).toBe(editor);
  expect(editor.readOnly).toBe(readOnly);
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[aria-label="切换到预览"]')!.click();
  });
  expect(editor.readOnly).toBe(true);
  expect(editor.value).toBe('正文');
});

it('预览勾选嵌套任务时只改对应标记，另一栏同步显示原文', async () => {
  const original = '# 📝\r\n\r\n- [ ] 同名\r\n  1. [ ] 同名\r\n\r\n> - [X] 同名\r\n';
  const onEdit = vi.fn();
  const note = useDocumentDrafts.getState().drafts.note!;
  useDocumentDrafts.setState({
    drafts: { note: { ...note, text: original, content: { ...note.content, text: original } } },
  });
  await act(async () =>
    root.render(
      <ContentLoaderProvider loader={{ ...loader, onEdit }}>
        <TextDocument entryId="note" groupId="left" />
        <TextDocument entryId="note" groupId="right" />
      </ContentLoaderProvider>,
    ),
  );
  const editor = container.querySelector('textarea')!;
  const task = container.querySelector<HTMLElement>('ol [role="checkbox"]')!;
  const scroller = container.querySelector('article')!.parentElement!;
  // 模拟滚动事件尚未送达时勾选，不能用上次记录的位置覆盖当前阅读位置。
  scroller.scrollTop = 300;
  await act(async () => task.click());
  expect(scroller.scrollTop).toBe(300);
  expect(onEdit).toHaveBeenCalledExactlyOnceWith('note');
  expect(task.getAttribute('aria-checked')).toBe('true');
  const updated = original.replace('1. [ ]', '1. [x]');
  expect(useDocumentDrafts.getState().drafts.note?.text).toBe(updated);
  expect(editor.value).toBe(updated.replaceAll('\r\n', '\n'));
  await act(async () => task.click());
  expect(useDocumentDrafts.getState().drafts.note?.text).toBe(original);
  await useDocumentDrafts.getState().save('note');
});

it('快捷键只切换当前分栏，长按不重复切换，切回预览后仍可再次编辑', async () => {
  useDocumentViews.setState({ views: {} });
  const bindings = defaultKeybindings();
  const documentShortcut = (event: KeyboardEvent, group: string) =>
    group === 'right' ? matchShortcut(bindings, event, 'document') : null;
  await act(async () =>
    root.render(
      <ContentLoaderProvider loader={{ ...loader, documentShortcut }}>
        <TextDocument entryId="note" groupId="left" />
        <TextDocument entryId="note" groupId="right" />
      </ContentLoaderProvider>,
    ),
  );
  const toggle = (repeat = false) =>
    act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', ctrlKey: true, repeat }));
    });
  await toggle();
  expect(container.querySelectorAll('article')).toHaveLength(1);
  const editor = container.querySelector('textarea')!;
  expect(editor.readOnly).toBe(false);
  await toggle(true);
  expect(container.querySelector('textarea')).toBe(editor);
  await toggle();
  expect(container.querySelectorAll('article')).toHaveLength(2);
  await toggle();
  expect(container.querySelector('textarea')?.value).toBe('正文');
});

it('在当前分栏复用同一个查找框，展开替换才进入源码，另一栏继续预览', async () => {
  useDocumentViews.setState({ views: {} });
  const bindings = defaultKeybindings();
  const documentShortcut = (event: KeyboardEvent, group: string) =>
    group === 'right' ? matchShortcut(bindings, event, 'document') : null;
  await act(async () =>
    root.render(
      <ContentLoaderProvider loader={{ ...loader, documentShortcut }}>
        <TextDocument entryId="note" groupId="left" />
        <TextDocument entryId="note" groupId="right" />
      </ContentLoaderProvider>,
    ),
  );
  const press = (key: string, ctrlKey = true) =>
    act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true }),
      );
    });
  await press('f');
  const input = container.querySelector('[role="search"] input');
  expect(document.activeElement).toBe(input);
  expect(container.querySelectorAll('article')).toHaveLength(2);
  await press('h');
  expect(container.querySelectorAll('[role="search"]')).toHaveLength(1);
  expect(container.querySelector('[role="search"] input')).toBe(input);
  expect(container.querySelectorAll('[role="search"] input')).toHaveLength(2);
  expect(container.querySelectorAll('article')).toHaveLength(1);
  expect(useDocumentViews.getState().views['document:note:right']?.mode).toBe('source');
  expect(container.querySelector('textarea')!.value).toBe('正文');
  await press('Escape', false);
  expect(container.querySelectorAll('[role="search"]')).toHaveLength(0);
});

it('预览与编辑共享滚动比例，模式切换按对方容器换算位置', async () => {
  // jsdom 无布局，给两类滚动容器一个固定可滚动深度：预览 1500、编辑器 750。
  Object.defineProperty(HTMLDivElement.prototype, 'scrollHeight', {
    value: 2000,
    configurable: true,
  });
  Object.defineProperty(HTMLDivElement.prototype, 'clientHeight', {
    value: 500,
    configurable: true,
  });
  Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
    value: 1000,
    configurable: true,
  });
  Object.defineProperty(HTMLTextAreaElement.prototype, 'clientHeight', {
    value: 250,
    configurable: true,
  });
  useDocumentViews.setState({ views: {} });
  await act(async () => {
    root.render(
      <ContentLoaderProvider loader={loader}>
        <TextDocument entryId="note" groupId="right" />
      </ContentLoaderProvider>,
    );
  });
  const preview = container.querySelector<HTMLDivElement>('.overflow-auto')!;
  preview.scrollTop = 750;
  await act(async () => preview.dispatchEvent(new Event('scroll')));
  expect(useDocumentViews.getState().views['document:note:right']?.scroll?.fraction).toBe(0.5);
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[aria-label="切换到代码"]')!.click();
  });
  expect(container.querySelector('textarea')!.scrollTop).toBe(375);
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[aria-label="切换到预览"]')!.click();
  });
  expect(container.querySelector<HTMLDivElement>('.overflow-auto')!.scrollTop).toBe(750);
});
