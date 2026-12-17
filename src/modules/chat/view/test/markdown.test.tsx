// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultRehypePlugins } from 'streamdown';
import { ChatTabSourceProvider } from '../chat-source';
import { inlineFileLinks, inlineMessageReferences } from '../message-references';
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
  '%s 回答在含 @ 引用的历史消息后仍显示短文件名，点击按各自会话定位',
  async (mode) => {
    const openFile = vi.fn().mockResolvedValue(undefined);
    const answer = [
      '位置：src/main.ts:42，`知识库/图解网络/复习 笔记.md:3` 和 `C:\\课程\\main.cpp:8`。',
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
            rehypePlugins={[
              ...Object.values(defaultRehypePlugins),
              [inlineMessageReferences, [{ key: '/docs/src/main.ts', title: 'src/main.ts' }]],
            ]}
          >
            {'阅读 @src/main.ts'}
          </ChatMarkdown>
          <ChatMarkdown
            rehypePlugins={[...Object.values(defaultRehypePlugins), [inlineFileLinks, 'history']]}
          >
            {'`src/main.ts:42`'}
          </ChatMarkdown>
          <ChatMarkdown
            mode={mode}
            rehypePlugins={[...Object.values(defaultRehypePlugins), [inlineFileLinks, 'study']]}
          >
            {answer}
          </ChatMarkdown>
        </ChatTabSourceProvider>,
      ),
    );
    expect(openFile).not.toHaveBeenCalled();
    expect(host.querySelector('[title="/docs/src/main.ts"]')?.textContent).toBe('main.ts');
    const links = host.querySelectorAll<HTMLButtonElement>('[data-slot="inline-button"]');
    expect(Array.from(links, (link) => link.textContent)).toEqual([
      'main.ts:42',
      'main.ts:42',
      '复习 笔记.md:3',
      'main.cpp:8',
      'main.ts:24',
      'missing.txt:3',
    ]);
    expect(links[2]?.title).toBe('知识库/图解网络/复习 笔记.md:3');
    await act(async () => links.forEach((link) => link.click()));
    expect(openFile.mock.calls).toEqual([
      ['history', 'src/main.ts', 42],
      ['study', 'src/main.ts', 42],
      ['study', '知识库/图解网络/复习 笔记.md', 3],
      ['study', 'C:\\课程\\main.cpp', 8],
      ['study', 'src/main.ts', 24],
      ['study', 'missing.txt', 3],
    ]);
  },
);
