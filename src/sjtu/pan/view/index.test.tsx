// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PanState } from '../contract';

const { invoke } = vi.hoisted(() => {
  const invoke = vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => undefined);
  window.dela = {
    bridge: { invoke, subscribe: () => () => {}, queryEvents: [] },
  } as unknown as NonNullable<typeof window.dela>;
  return { invoke };
});
vi.mock('../../../modules/workspace/view', () => ({
  useWorkspaceStore: { getState: () => ({ refresh: async () => {} }) },
}));
import { panView } from './index';

let root: Root;
let container: HTMLDivElement;
let query: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  query = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
});

async function render(overrides: Partial<PanState> = {}) {
  query.setQueryData(['pan', 'state'], {
    busy: true,
    message: '',
    confirmation: null,
    result: null,
    ...overrides,
  });
  const Header = panView.projectHeader!;
  await act(async () =>
    root.render(
      <QueryClientProvider client={query}>
        <Header />
      </QueryClientProvider>,
    ),
  );
}
afterEach(async () => {
  await act(async () => root.unmount());
  query.clear();
  container.remove();
  vi.unstubAllGlobals();
});

const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.textContent === text,
  )!;

it.each([false, true])(
  'sends upload confirmation only after the user chooses accept=%s',
  async (accept) => {
    const confirmation = {
      id: crypto.randomUUID(),
      name: 'Golang Learning',
      path: 'E:/Documents/Golang Learning',
    };
    await render({ confirmation });
    expect(invoke).not.toHaveBeenCalled();
    await act(async () => button(accept ? '上传项目' : '取消').click());
    expect(invoke).toHaveBeenCalledExactlyOnceWith('pan:confirmUpload', {
      confirmationId: confirmation.id,
      accept,
    });
  },
);

it('persists the startup switch through the existing settings row', async () => {
  invoke.mockImplementation(async () => false);
  query.setQueryData(['pan', 'autoPull'], true);
  const Settings = panView.settings!.storage!;
  await act(async () =>
    root.render(
      <QueryClientProvider client={query}>
        <Settings />
      </QueryClientProvider>,
    ),
  );
  const toggle = container.querySelector<HTMLButtonElement>('[role="switch"]')!;
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  await act(async () => toggle.click());
  expect(invoke).toHaveBeenCalledWith('pan:setAutoPull', false);
  expect(query.getQueryData(['pan', 'autoPull'])).toBe(false);
});
