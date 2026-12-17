// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultRehypePlugins } from 'streamdown';
import { ChatTabSourceProvider } from '../chat-source';
import { inlineFileLinks } from '../message-references';
import { ChatMarkdown } from '../markdown';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('static 模式保留未闭合尖括号之后的正文', async () => {
  await act(async () => {
    root.render(<ChatMarkdown>{'n<m 后面的内容'}</ChatMarkdown>);
  });

  expect(host.textContent).toContain('后面的内容');

  // 用户消息同样走 static，不能被 remend 当成未闭合标签截断。
  await act(async () => {
    root.render(<ChatMarkdown>{'a <b dsadas'}</ChatMarkdown>);
  });

  expect(host.textContent).toBe('a <b dsadas');
});

it.each(['static', 'streaming'] as const)(
  '%s 回答仅在点击文件位置时请求打开，不改写外链和代码块',
  async (mode) => {
    const openFile = vi.fn().mockResolvedValue(undefined);
    const answer = [
      '位置：src/main.ts:42，`复习 笔记.md:3` 和 `C:\\课程\\main.cpp:8`。',
      '见src/main.ts:24 和 test.org:443 保持原文。见`src/main.ts:24` 和 missing.txt:3。',
      '时间 14:30，错误行号 main.ts:0，网址 [demo.ts:12](https://example.com)，端口 localhost:8000。',
      '```text\n不要打开 src/example.ts:8\n```',
    ].join('\n\n');
    await act(async () =>
      root.render(
        <ChatTabSourceProvider
          source={{
            navigate: () => false,
            workbench: { open: vi.fn(), openDocument: vi.fn(), close: vi.fn() },
            opensLink: () => false,
            replyActions: [],
            referenceSource: { Entries: () => null, openFile },
          }}
        >
          <ChatMarkdown
            mode={mode}
            rehypePlugins={[...Object.values(defaultRehypePlugins), inlineFileLinks('study')]}
          >
            {answer}
          </ChatMarkdown>
        </ChatTabSourceProvider>,
      ),
    );
    expect(openFile).not.toHaveBeenCalled();
    const links = host.querySelectorAll<HTMLButtonElement>('[data-slot="inline-button"]');
    await act(async () => links.forEach((link) => link.click()));
    expect(openFile.mock.calls).toEqual([
      ['study', 'src/main.ts', 42],
      ['study', '复习 笔记.md', 3],
      ['study', 'C:\\课程\\main.cpp', 8],
      ['study', 'src/main.ts', 24],
      ['study', 'missing.txt', 3],
    ]);
  },
);
