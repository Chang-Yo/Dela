// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultKeybindings, matchShortcut } from '../../../settings/contract';
import { dismissToast, toasts } from '@dela-internal/components/toaster';
import { TextDocument } from '@dela-agent/editor/TextDocument';
import { ContentLoaderProvider, type ContentLoader } from '../loader';
import { useDocumentDrafts } from '../drafts';
import { revealDocumentLine, useDocumentViews } from '@dela-agent/editor/view-memory';

vi.mock('@dela-agent/editor/TextEditor', () => ({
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

it('从回答跳到 Markdown 直接进入源码，再次定位不覆盖草稿', async () => {
  const id = '课程/笔记.md';
  const note = useDocumentDrafts.getState().drafts.note!;
  useDocumentDrafts.setState({ drafts: { [id]: { ...note, text: '未保存的内容' } } });
  revealDocumentLine(id, 'right', 1);
  await act(async () => {
    root.render(
      <ContentLoaderProvider loader={loader}>
        <TextDocument entryId={id} groupId="right" />
      </ContentLoaderProvider>,
    );
  });
  const editor = container.querySelector('textarea')!;
  expect(editor.readOnly).toBe(false);
  expect(editor.value).toBe('未保存的内容');
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[aria-label="切换到预览"]')!.click();
  });
  expect(container.querySelector('textarea')).toBeNull();
  await act(async () => revealDocumentLine(id, 'right', 1));
  const again = container.querySelector('textarea')!;
  expect(again.readOnly).toBe(false);
  await act(async () => revealDocumentLine(id, 'right', 1));
  expect(container.querySelector('textarea')).toBe(again);
  expect(again.readOnly).toBe(false);
  expect(again.value).toBe('未保存的内容');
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
  await act(async () => revealDocumentLine('note', 'right', 1));
  expect(container.querySelector('textarea')).toBe(editor);
  expect(editor.readOnly).toBe(readOnly);
});

it.each(['text', 'markdown'] as const)('大文件 %s 默认只读，主动切换后才可编辑', async (format) => {
  useDocumentViews.setState({ views: {} });
  const note = useDocumentDrafts.getState().drafts.note!;
  useDocumentDrafts.setState({
    drafts: { note: { ...note, content: { ...note.content, format, large: true } } },
  });
  await act(async () => {
    root.render(
      <ContentLoaderProvider loader={{ ...loader, documentShortcut: () => 'toggle-document-mode' }}>
        <TextDocument entryId="note" groupId="right" />
      </ContentLoaderProvider>,
    );
  });
  const editor = container.querySelector('textarea')!;
  expect(editor.readOnly).toBe(true);
  await act(async () => revealDocumentLine('note', 'right', 1));
  expect(editor.readOnly).toBe(true);
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[aria-label="编辑文件"]')!.click();
  });
  expect(editor.readOnly).toBe(false);
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', ctrlKey: true }));
  });
  expect(container.querySelector('textarea')).toBe(editor);
  expect(editor.readOnly).toBe(true);
});

it.each([false, true])('只读文件不能通过快捷键编辑（截断：%s）', async (truncated) => {
  useDocumentViews.setState({ views: {} });
  const note = useDocumentDrafts.getState().drafts.note!;
  const content = { ...note.content, large: true, readOnly: true, truncated };
  useDocumentDrafts.setState({ drafts: { note: { ...note, content } } });
  await act(async () => {
    root.render(
      <ContentLoaderProvider loader={{ ...loader, documentShortcut: () => 'toggle-document-mode' }}>
        <TextDocument entryId="note" groupId="right" />
      </ContentLoaderProvider>,
    );
  });
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', ctrlKey: true }));
  });
  expect(container.querySelector('textarea')?.readOnly).toBe(true);
  expect(useDocumentViews.getState().views['document:note:right']?.mode ?? 'preview').toBe(
    'preview',
  );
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

it('查找条只在当前分栏展开；预览下替换禁用并提示，切到源码后 Mod+H 聚焦替换框', async () => {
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
  await press('h');
  expect(toasts().at(-1)?.title).toBe('替换前请先进入编辑模式');
  for (const toast of toasts()) dismissToast(toast.id);
  await press('f');
  expect(container.querySelectorAll('[role="search"]')).toHaveLength(1);
  expect(document.activeElement).toBe(container.querySelector('[aria-label="查找内容"]'));
  expect(container.querySelectorAll('article')).toHaveLength(2);
  // 预览下替换段照常显示但禁用，快捷键只提示、不切模式。
  const blocked = container.querySelector<HTMLInputElement>('[aria-label="替换为"]')!;
  expect(blocked.disabled).toBe(true);
  await press('h');
  expect(container.querySelectorAll('article')).toHaveLength(2);
  expect(useDocumentViews.getState().views['document:note:right']?.mode ?? 'preview').toBe(
    'preview',
  );
  await vi.waitFor(() =>
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain(
      '替换前请先进入编辑模式',
    ),
  );
  const search = container.querySelector<HTMLInputElement>('[aria-label="查找内容"]')!;
  await press('e');
  expect(container.querySelectorAll('article')).toHaveLength(1);
  expect(useDocumentViews.getState().views['document:note:right']?.mode).toBe('source');
  expect(document.activeElement).toBe(search);
  const replacement = container.querySelector<HTMLInputElement>('[aria-label="替换为"]')!;
  expect(replacement.disabled).toBe(false);
  await press('h');
  expect(document.activeElement).toBe(replacement);
  replacement.blur();
  await press('h');
  expect(document.activeElement).toBe(replacement);
  await press('f');
  search.blur();
  await press('f');
  expect(document.activeElement).toBe(search);
  expect(container.querySelectorAll('[role="search"]')).toHaveLength(1);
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
