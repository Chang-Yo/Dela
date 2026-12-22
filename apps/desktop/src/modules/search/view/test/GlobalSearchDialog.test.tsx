// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { GlobalSearchDialog } from '../GlobalSearchDialog';

it('输入法选词期间保留搜索结果的选中项，选词后可用方向键和回车打开', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const hits = ['课程', '课程资料'].map((title) => ({
    id: title,
    title,
    subtitle: null,
    target: { page: 'chat', projectId: title },
  }));
  client.setQueryData(
    ['search', ''],
    [{ id: 'projects', icon: 'folder', label: '项目', hits, truncated: false }],
  );
  const select = vi.fn();
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <GlobalSearchDialog open onOpenChange={vi.fn()} onSelect={select} />
        </QueryClientProvider>,
      ),
    );
    const input = document.querySelector<HTMLInputElement>('[role="combobox"]')!;
    for (const result of document.querySelectorAll('[role="option"]'))
      result.scrollIntoView = vi.fn();
    const press = async (key: string, isComposing = false) => {
      const event = new KeyboardEvent('keydown', {
        key,
        isComposing,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => input.dispatchEvent(event));
    };
    await press('ArrowDown', true);
    await press('Enter', true);
    await press('ArrowDown');
    await press('Enter');
    expect(select).toHaveBeenCalledExactlyOnceWith(hits[1]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
    vi.unstubAllGlobals();
  }
});
