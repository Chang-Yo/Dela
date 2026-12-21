import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => {
  const invoke = vi.fn();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { dela: { bridge: { invoke, subscribe: () => () => {} } } },
  });
  return invoke;
});
import { useDocumentDrafts } from '../drafts';
import type { DocumentContent } from '@dela-agent/platform/protocol/workbench';

const content: DocumentContent = { title: 'Note', format: 'markdown', text: 'old', revision: 'r1' };

function installDela(
  read: (id: string) => Promise<DocumentContent>,
  saveNote: (input: { id: string; text: string; revision: string }) => Promise<string>,
) {
  const readMock = vi.fn(read);
  const saveMock = vi.fn(saveNote);
  invoke.mockImplementation((channel: string, input: never) =>
    channel === 'workspace:read' ? readMock(input) : saveMock(input),
  );
  return { readMock, saveMock };
}

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  useDocumentDrafts.setState({
    drafts: {},
    openKeys: [],
    loading: {},
    saving: {},
    scheduledSaves: {},
  });
});

beforeEach(() => vi.useFakeTimers());

describe('draft relocation', () => {
  it('移动 Mac 目录保留文件名和正文，不迁移同前缀的兄弟文件草稿', () => {
    const draft = { content, text: 'unsaved', saving: false, error: null };
    const child = '/repo/a/note\\draft.md';
    const sibling = '/repo/a\\note.md';
    useDocumentDrafts.setState({ drafts: { [child]: draft, [sibling]: draft } });
    useDocumentDrafts.getState().relocatePaths('/repo/a', '/repo/b');
    expect(useDocumentDrafts.getState().drafts).toEqual({
      '/repo/b/note\\draft.md': { ...draft, content: { ...content, title: 'note\\draft.md' } },
      [sibling]: draft,
    });
  });
});

describe('draft debounce', () => {
  it('saves once with the latest text after 600ms; each edit restarts the timer', async () => {
    const { saveMock } = installDela(
      async () => ({ ...content }),
      vi.fn(async () => 'r2'),
    );
    const store = useDocumentDrafts.getState();
    await store.load('debounce');
    store.edit('debounce', 'a');
    await vi.advanceTimersByTimeAsync(599);
    expect(saveMock).not.toHaveBeenCalled();
    store.edit('debounce', 'b');
    await vi.advanceTimersByTimeAsync(599);
    expect(saveMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(saveMock).toHaveBeenCalledWith({ id: 'debounce', text: 'b', revision: 'r1' });
    expect(useDocumentDrafts.getState().drafts['debounce']).toMatchObject({
      text: 'b',
      content: { text: 'b', revision: 'r2' },
      saving: false,
      error: null,
    });
  });
});

describe('draft save mutex', () => {
  it('shares an in-flight save and persists the latest text observed before it finishes', async () => {
    const finishes: ((revision: string) => void)[] = [];
    const { saveMock } = installDela(
      async () => ({ ...content }),
      () => new Promise<string>((resolve) => finishes.push(resolve)),
    );
    const store = useDocumentDrafts.getState();
    await store.load('mutex');
    store.edit('mutex', 'first');
    const first = store.save('mutex');
    store.edit('mutex', 'latest');
    const second = store.save('mutex');
    expect(second).toBe(first);
    finishes.shift()!('r2');
    await vi.advanceTimersByTimeAsync(0);
    finishes.shift()!('r3');
    await first;
    expect(saveMock).toHaveBeenCalledTimes(2);
    expect(saveMock).toHaveBeenLastCalledWith({ id: 'mutex', text: 'latest', revision: 'r2' });
    expect(useDocumentDrafts.getState().drafts['mutex']).toMatchObject({
      text: 'latest',
      content: { text: 'latest', revision: 'r3' },
      saving: false,
      error: null,
    });
  });

  it('resolves false on a failed save and retains the dirty draft for retry or recovery', async () => {
    const { saveMock } = installDela(
      async () => ({ ...content }),
      vi.fn(async () => {
        throw new Error('disk full');
      }),
    );
    const store = useDocumentDrafts.getState();
    await store.load('failed');
    store.edit('failed', 'draft');
    await expect(store.save('failed')).resolves.toBe(false);
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(useDocumentDrafts.getState().drafts['failed']).toMatchObject({
      text: 'draft',
      content,
      saving: false,
      error: 'disk full',
    });
  });
});

describe('draft load', () => {
  it('uses already loaded content without another read and preserves edits on remount', async () => {
    const { readMock } = installDela(
      async () => content,
      async () => 'r2',
    );
    const store = useDocumentDrafts.getState();
    await store.load('loaded', 'open', content);
    expect(useDocumentDrafts.getState().drafts.loaded?.text).toBe('old');
    store.edit('loaded', 'unsaved');
    await store.load('loaded', 'open', { ...content, text: 'from disk' });
    await store.load('loaded', 'refresh');
    expect(useDocumentDrafts.getState().drafts.loaded?.text).toBe('unsaved');
    expect(readMock).not.toHaveBeenCalled();
  });

  it('shares one in-flight load and reuses the existing draft on later loads', async () => {
    let pending!: (value: typeof content) => void;
    const { readMock } = installDela(
      () => new Promise((resolve) => (pending = resolve)),
      vi.fn(async () => 'r2'),
    );
    const store = useDocumentDrafts.getState();
    const first = store.load('load');
    const second = store.load('load');
    pending({ ...content });
    await Promise.all([first, second]);
    expect(readMock).toHaveBeenCalledTimes(1);
    await store.load('load');
    expect(readMock).toHaveBeenCalledTimes(1);
  });

  it('两次刷新重叠时，迟到的旧正文不能覆盖新版本', async () => {
    let finish!: (value: DocumentContent) => void;
    const first = new Promise<DocumentContent>((resolve) => {
      finish = resolve;
    });
    const { readMock } = installDela(
      async () => ({ ...content, text: '新版', revision: 'r2' }),
      async () => 'r3',
    );
    readMock.mockReturnValueOnce(first);
    const store = useDocumentDrafts.getState();
    await store.load('note', 'open', content);
    const focus = store.load('note', 'refresh');
    const sessionEnd = store.load('note', 'refresh');
    finish(content);
    await Promise.all([focus, sessionEnd]);
    expect(useDocumentDrafts.getState().drafts.note).toMatchObject({
      text: '新版',
      content: { text: '新版', revision: 'r2' },
    });
  });

  it('keeps a newer edit when a refresh started before that edit', async () => {
    let finish!: (value: typeof content) => void;
    const { readMock } = installDela(
      () => new Promise((resolve) => (finish = resolve)),
      vi.fn(async () => 'r2'),
    );
    const store = useDocumentDrafts.getState();
    const first = store.load('force');
    finish({ ...content });
    await first;
    expect(readMock).toHaveBeenCalledTimes(1);
    const pending = store.load('force', 'refresh');
    store.edit('force', 'newer');
    finish({ ...content, text: 'from disk', revision: 'r3' });
    await pending;
    expect(readMock).toHaveBeenCalledTimes(2);
    expect(useDocumentDrafts.getState().drafts['force']).toMatchObject({
      text: 'newer',
      content,
    });
  });

  it('waits for an in-flight save before a refresh, then replaces clean content', async () => {
    const finishes: ((revision: string) => void)[] = [];
    let reads = 0;
    installDela(
      async () => {
        reads += 1;
        return reads === 1 ? { ...content } : { ...content, text: 'fresh', revision: 'r9' };
      },
      () => new Promise<string>((resolve) => finishes.push(resolve)),
    );
    const store = useDocumentDrafts.getState();
    await store.load('reload');
    store.edit('reload', 'draft');
    const saving = store.save('reload');
    const forcing = store.load('reload', 'refresh');
    finishes.shift()!('r2');
    await saving;
    await forcing;
    expect(useDocumentDrafts.getState().drafts['reload']).toMatchObject({
      text: 'fresh',
      content: { text: 'fresh', revision: 'r9' },
      error: null,
    });
  });
});

describe('draft close', () => {
  it('repeated loads share a draft; closing flushes once and clears the document', async () => {
    const { saveMock } = installDela(
      async () => ({ ...content }),
      vi.fn(async () => 'r2'),
    );
    const store = useDocumentDrafts.getState();
    await store.load('shared');
    await store.load('shared');
    store.edit('shared', 'draft');
    await expect(store.close('shared')).resolves.toBe(true);
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(useDocumentDrafts.getState().drafts['shared']).toBeUndefined();
  });

  it('returns false and keeps the dirty draft reachable when the close flush fails', async () => {
    installDela(
      async () => ({ ...content }),
      vi.fn(async () => {
        throw new Error('disk full');
      }),
    );
    const store = useDocumentDrafts.getState();
    await store.load('dirty');
    store.edit('dirty', 'draft');
    await expect(store.close('dirty')).resolves.toBe(false);
    expect(useDocumentDrafts.getState().drafts['dirty']).toMatchObject({
      text: 'draft',
      saving: false,
      error: 'disk full',
    });
  });
});
