// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { dismissToast, toasts } from '@dela/ui/toast';
import { DocumentTab } from '../DocumentTab';
import { ContentLoaderProvider, type ContentLoader } from '../loader';
import { useWorkspaceStore } from '../../../workspace/view';
import type { WorkspaceEntry } from '../../../workspace/contract';
import { parseDocumentTabId, type DocumentTarget } from '../tab-id';

describe('parseDocumentTabId', () => {
  it('工作区条目：document:{entryId}', () => {
    expect(
      parseDocumentTabId('document:00000000-0000-4000-8000-000000000002'),
    ).toEqual<DocumentTarget>({ entryId: '00000000-0000-4000-8000-000000000002' });
  });

  it('@ 引用型资料：document:source:{原 documentKey} 保留原 key 全文', () => {
    expect(parseDocumentTabId('document:source:file:123')).toEqual<DocumentTarget>({
      sourceId: 'file:123',
    });
    expect(parseDocumentTabId('document:source:shuiyuan-topic:456')).toEqual<DocumentTarget>({
      sourceId: 'shuiyuan-topic:456',
    });
  });

  it('空载荷返回 null', () => {
    expect(parseDocumentTabId('document:')).toBeNull();
    expect(parseDocumentTabId('document:source:')).toBeNull();
  });

  it('其他标签 kind 返回 null', () => {
    expect(parseDocumentTabId('chat:abc')).toBeNull();
    expect(parseDocumentTabId('review:abc')).toBeNull();
  });
});

vi.mock('../PdfReader', () => ({ PdfReader: () => <div aria-label="PDF 阅读器" /> }));
vi.mock('@dela/editor/TextDocument', () => ({
  TextDocument: () => <div aria-label="文本编辑器" />,
}));

it('同一大文件在两栏打开，重新挂载时只读取一次并提示一次', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const client = new QueryClient();
  const root = createRoot(document.createElement('div'));
  const loader: ContentLoader = {
    loadDocument: vi.fn(async () => ({
      content: { title: 'large.md', format: 'markdown' as const, large: true, revision: 'r1' },
    })),
    openLink: vi.fn(),
    navigate: vi.fn(),
  };
  try {
    await act(async () => {
      root.render(
        <StrictMode>
          <QueryClientProvider client={client}>
            <ContentLoaderProvider loader={loader}>
              <DocumentTab tabId="document:large.md" groupId="left" />
              <DocumentTab tabId="document:large.md" groupId="right" />
            </ContentLoaderProvider>
          </QueryClientProvider>
        </StrictMode>,
      );
    });
    expect(loader.loadDocument).toHaveBeenCalledTimes(1);
    expect(toasts().map((toast) => toast.variant)).toEqual(['warning']);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    for (const toast of toasts()) dismissToast(toast.id);
    vi.unstubAllGlobals();
  }
});

it('文件树缓存释放与折叠后重新打开，都按实际格式显示 PDF', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const id = '00000000-0000-4000-8000-000000000002';
  const tabId = `document:${id}` as const;
  const file: WorkspaceEntry = {
    id,
    parentId: 'project',
    name: 'Lect.01.pdf',
    kind: 'file',
    updatedAt: '',
  };
  const previous = useWorkspaceStore.getState();
  useWorkspaceStore.setState({
    overview: { entries: [], directory: '' },
    workspace: { entries: [file], directory: '' },
    directories: { project: [file] },
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const doc = {
    content: { title: file.name, format: 'pdf' as const, previewUrl: 'dela-resource://test/pdf' },
  };
  queryClient.setQueryData(['preview', tabId], doc);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <ContentLoaderProvider
          loader={{ loadDocument: vi.fn(async () => doc), openLink: vi.fn(), navigate: vi.fn() }}
        >
          <DocumentTab tabId={tabId} groupId="primary" />
        </ContentLoaderProvider>
      </QueryClientProvider>,
    );
  try {
    await act(async () => render());
    expect(host.querySelector('[aria-label="PDF 阅读器"]')).not.toBeNull();
    await act(async () => useWorkspaceStore.getState().releaseDirectory('project'));
    expect(useWorkspaceStore.getState().workspace.entries).toHaveLength(0);
    expect(host.querySelector('[aria-label="PDF 阅读器"]')).not.toBeNull();
    await act(async () => root.render(null));
    await act(async () => render());
    expect(host.querySelector('[aria-label="PDF 阅读器"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    host.remove();
    useWorkspaceStore.setState(previous);
    vi.unstubAllGlobals();
  }
});
