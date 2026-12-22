// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { selectionContext } from '@dela-agent/platform/protocol/selection';
import type { SelectionFloat } from '@dela-internal/components/selection-float';
import { ContentLoaderProvider, type ContentLoader } from '../loader';
import { PdfSelectionActions } from '../PdfSelectionActions';

vi.mock('@dela-internal/components/selection-float', () => ({
  SelectionFloat: ({ children }: ComponentProps<typeof SelectionFloat>) =>
    children(
      { quote: '段落', range: document.createRange() },
      { editing: false, setEditing: vi.fn(), close: vi.fn() },
    ),
}));

it('没有解释扩展仍能高亮，只有工作台接入后才提供选区上下文', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  const client = new QueryClient();
  const loader: ContentLoader = { loadDocument: vi.fn(), openLink: vi.fn() };
  const highlight = vi.fn(async () => {});
  const context = selectionContext('上文', '段落', '下文');
  const render = (action?: ContentLoader['selectionAction'], entryId?: string) =>
    act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <ContentLoaderProvider loader={{ ...loader, selectionAction: action }}>
            <PdfSelectionActions
              rootRef={{ current: null }}
              selection={{ text: '段落', rects: [], context: action ? context : undefined }}
              title="讲义"
              entryId={entryId}
              disabled={false}
              onHighlight={highlight}
            />
          </ContentLoaderProvider>
        </QueryClientProvider>,
      );
    });
  const button = (title: string) =>
    [...container.querySelectorAll('button')].find((el) => el.textContent === title);
  try {
    await render();
    expect(button('解释')).toBeUndefined();
    await act(async () => button('高亮')!.click());
    expect(highlight).toHaveBeenCalledWith(
      expect.objectContaining({ text: '段落' }),
      'yellow',
      'block',
    );
    const action: NonNullable<ContentLoader['selectionAction']> = {
      label: '解释',
      Icon: () => null,
      Panel: ({ context }) => <span>{context.before + context.quote + context.after}</span>,
    };
    await render(action);
    await act(async () => button('解释')!.click());
    expect(container.textContent).toContain('上文段落下文');
    await render(action, crypto.randomUUID() + ':/server/file.pdf');
    expect(button('解释')).toBeUndefined();
    expect(button('高亮')?.disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    vi.unstubAllGlobals();
  }
});
