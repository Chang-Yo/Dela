// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultRehypePlugins } from 'streamdown';
import { expect, it, vi } from 'vitest';
import { ChatMarkdown } from '../markdown';
import { inlineMessageReferences } from '../message-references';

vi.mock('../../../preview/view/mermaid', () => ({
  mermaidConfig: () => ({}),
  renderMermaid: vi.fn(),
}));

it('文件和会话引用保留在 Markdown 正文中的原位置', () => {
  const options = [
    { key: '/project/src/prompt.ts', title: 'src/prompt.ts' },
    { key: 'session-1', title: '理解审美偏好', session: true as const },
  ];
  const html = renderToStaticMarkup(
    <ChatMarkdown
      rehypePlugins={[...Object.values(defaultRehypePlugins), inlineMessageReferences(options)]}
    >
      {'阅读 @src/prompt.ts 再看 #理解审美偏好。'}
    </ChatMarkdown>,
  );
  const root = document.createElement('div');
  root.innerHTML = html;
  expect(root.querySelector('p')?.textContent).toBe('阅读 prompt.ts 再看 理解审美偏好。');
  expect(
    [...root.querySelectorAll('p [title]')].map((reference) => reference.getAttribute('title')),
  ).toEqual(['/project/src/prompt.ts', 'session-1']);
});
