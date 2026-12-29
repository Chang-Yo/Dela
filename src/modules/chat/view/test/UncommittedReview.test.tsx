// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FileChangeDetail } from '../../../../core/protocol/agent';
import type { UncommittedChanges } from '../../../../core/protocol/changes';

// 契约客户端在模块加载时取 bridge，须先于导入面板装好；各用例只重编程 handler。
const { api, dela } = vi.hoisted(() => {
  const api = {
    readUncommittedChanges: vi.fn<(sessionId: string) => Promise<UncommittedChanges>>(),
    readUncommittedFileChange:
      vi.fn<
        (input: { sessionId: string; path: string; oldPath?: string }) => Promise<FileChangeDetail>
      >(),
  };
  const dela = {
    bridge: {
      invoke: (channel: string, input: never) =>
        api[channel.slice('chat:'.length) as keyof typeof api](input),
      subscribe: () => () => {},
    },
  } as unknown as NonNullable<typeof window.dela>;
  window.dela = dela;
  return { api, dela };
});
import { UncommittedReview } from '../review/UncommittedReview';

vi.mock('../review/pierre-diff', () => ({
  DiffScroller: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PatchDiffView: () => null,
  ReviewDiffView: ({ path }: { path: string }) => <div data-mock-diff={path} />,
}));

const sessionId = '0197d5a2-7b1e-7cc2-9f3a-5e6d1c2b3a4d';

const detailOf = (path: string): FileChangeDetail => ({
  path,
  status: 'modified',
  beforeBytes: 1,
  afterBytes: 2,
  textDiff: true,
  before: '旧\n',
  after: '新\n',
  patch: `@@ -1,1 +1,1 @@\n-旧\n+${path}\n`,
  note: null,
});

function summaryFixture(overrides: Partial<UncommittedChanges> = {}): UncommittedChanges {
  return {
    available: true,
    reason: null,
    cwd: 'E:\\workspace\\Test',
    repositoryRoot: 'E:\\workspace\\Test',
    head: '812a85afe35c1c1ea9b4b2a56dd7aa4f33254f10',
    warnings: [],
    files: [
      {
        path: 'src/app.ts',
        status: 'modified',
        beforeBytes: 10,
        afterBytes: 20,
        textDiff: true,
        stat: { added: 3, deleted: 1 },
      },
      {
        path: 'new.py',
        status: 'added',
        beforeBytes: null,
        afterBytes: 5,
        textDiff: true,
        stat: { added: 5, deleted: 0 },
      },
    ],
    ...overrides,
  };
}

let host: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

async function render() {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <UncommittedReview sessionId={sessionId} />
      </QueryClientProvider>,
    ),
  );
  await settle();
  await settle();
}

beforeEach(() => {
  api.readUncommittedChanges.mockImplementation(async () => summaryFixture());
  api.readUncommittedFileChange.mockImplementation(async ({ path }) => detailOf(path));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  window.dela = dela;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete window.dela;
  vi.clearAllMocks();
});

it('非 Git 目录不读取文件详情', async () => {
  api.readUncommittedChanges.mockResolvedValue(
    summaryFixture({ available: false, reason: 'not-git', files: [] }),
  );
  await render();
  expect(api.readUncommittedFileChange).not.toHaveBeenCalled();
});

it('垂直折叠流默认展开首个文本文件，支持多文件展开、折叠与刷新重置', async () => {
  api.readUncommittedChanges.mockImplementation(async () => summaryFixture());
  await render();
  expect(api.readUncommittedFileChange).toHaveBeenLastCalledWith({ sessionId, path: 'src/app.ts' });

  const toggleSecond = host.querySelector<HTMLButtonElement>(
    '[data-review-file="new.py"] button[aria-expanded]',
  )!;
  await act(async () => toggleSecond.click());
  await settle();
  expect(api.readUncommittedFileChange).toHaveBeenLastCalledWith({ sessionId, path: 'new.py' });
  expect(host.querySelectorAll('[data-mock-diff]')).toHaveLength(2);

  const collapseBtn = host.querySelector<HTMLButtonElement>('[aria-label="全部折叠"]')!;
  await act(async () => collapseBtn.click());
  expect(host.querySelectorAll('[data-mock-diff]')).toHaveLength(0);
  expect(host.querySelector('[aria-label="全部折叠"]')).toBeNull();

  const expandBtn = host.querySelector<HTMLButtonElement>('[aria-label="全部展开"]')!;
  await act(async () => expandBtn.click());
  await settle();
  expect(host.querySelectorAll('[data-mock-diff]')).toHaveLength(2);
  expect(host.querySelector('[aria-label="全部折叠"]')).not.toBeNull();

  api.readUncommittedChanges.mockResolvedValue(
    summaryFixture({
      files: [
        { path: 'gone.log', status: 'deleted', beforeBytes: 1, afterBytes: null, textDiff: true },
      ],
    }),
  );
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="刷新改动"]')!.click());
  await settle();
  await settle();
  expect(host.querySelector('[aria-current="true"]')?.textContent).toContain('gone.log');
  expect(api.readUncommittedFileChange).toHaveBeenLastCalledWith({ sessionId, path: 'gone.log' });
});

it('展示增删行统计与重命名路径，二进制文件展开不发起文本详情请求', async () => {
  api.readUncommittedChanges.mockResolvedValue(
    summaryFixture({
      files: [
        {
          path: 'src/renamed.ts',
          oldPath: 'src/old.ts',
          status: 'renamed',
          beforeBytes: null,
          afterBytes: null,
          textDiff: true,
          stat: { added: 4, deleted: 2 },
        },
        {
          path: 'assets/logo.png',
          status: 'added',
          beforeBytes: null,
          afterBytes: 1200,
          textDiff: false,
          stat: null,
        },
      ],
    }),
  );
  await render();
  const row = host.querySelector('[data-review-file="src/renamed.ts"] button[aria-expanded]')!;
  expect(row.textContent).toContain('old.ts → renamed.ts');
  expect(row.textContent).toContain('+4');
  expect(row.textContent).toContain('-2');
  expect(api.readUncommittedFileChange).toHaveBeenLastCalledWith({
    sessionId,
    path: 'src/renamed.ts',
    oldPath: 'src/old.ts',
  });

  api.readUncommittedFileChange.mockClear();
  const binaryRow = host.querySelector<HTMLButtonElement>(
    '[data-review-file="assets/logo.png"] button[aria-expanded]',
  )!;
  await act(async () => binaryRow.click());
  expect(api.readUncommittedFileChange).not.toHaveBeenCalled();
  expect(host.textContent).toContain('二进制或非 UTF-8 文件');
});

it('支持按需展开筛选条与纯图标分栏切换', async () => {
  api.readUncommittedChanges.mockImplementation(async () => summaryFixture());
  await render();

  expect(host.querySelector('[aria-label="按路径筛选文件"]')).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="筛选文件"]')!.click());

  const input = host.querySelector<HTMLInputElement>('[aria-label="按路径筛选文件"]')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(input, 'new.py');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelectorAll('[data-review-file]')).toHaveLength(1);
  expect(host.querySelector('[data-review-file="new.py"]')).not.toBeNull();

  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="关闭筛选"]')!.click());
  expect(host.querySelector('[aria-label="按路径筛选文件"]')).toBeNull();
  expect(host.querySelectorAll('[data-review-file]')).toHaveLength(2);

  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="分栏对比"]')!.click());
  expect(host.querySelector('[aria-label="统一视图"]')).not.toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="统一视图"]')!.click());
  expect(host.querySelector('[aria-label="分栏对比"]')).not.toBeNull();
});
