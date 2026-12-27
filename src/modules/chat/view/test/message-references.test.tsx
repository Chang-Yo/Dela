// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ChatMarkdown } from '../markdown';
import { messageMarkdown } from '../message-references';
import { matchReferenceTokens, referenceText } from '../reference-tokens';

vi.mock('../../../preview/view/mermaid', () => ({
  mermaidConfig: () => ({}),
  renderMermaid: vi.fn(),
}));

it('文件和会话引用保留在 Markdown 正文中的原位置', () => {
  const options = [
    { key: '/project/src/prompt.ts', title: 'src/prompt.ts' },
    { key: 'session-1', title: '理解审美偏好', kind: 'session' as const },
  ];
  const text = '阅读 @src/prompt.ts 再看 #理解审美偏好。';
  const html = renderToStaticMarkup(
    <ChatMarkdown {...messageMarkdown(text, matchReferenceTokens(text, options))} />,
  );
  const root = document.createElement('div');
  root.innerHTML = html;
  expect(root.querySelector('p')?.textContent).toBe('阅读 prompt.ts 再看 理解审美偏好。');
  expect(
    [...root.querySelectorAll('p [title]')].map((reference) => reference.getAttribute('title')),
  ).toEqual(['/project/src/prompt.ts', 'session-1']);
});

it('标题整体按纯文本显示，尖括号、反引号、网址和图片不参与正文排版', () => {
  const titles = [
    '理解 `std::vector` 的扩容',
    '如何使用 #include <iostream>',
    '查看 https://example.org 与 **示例**',
    '![图](https://example.invalid/image.png) 和 $x$',
  ];
  const options = titles.map((title, i) => ({ key: String(i), title, kind: 'session' as const }));
  const text = `**参考**${options.map(referenceText).join('、')}，用 \`C++\` 解释。`;
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(
    <ChatMarkdown {...messageMarkdown(text, matchReferenceTokens(text, options))} />,
  );
  expect([...root.querySelectorAll('p [title]')].map((el) => el.textContent)).toEqual(titles);
  expect(root.querySelector('a, img, iostream')).toBeNull();
  expect(root.querySelector('[data-streamdown="strong"]')?.textContent).toBe('参考');
  expect(root.querySelector('code')?.textContent).toBe('C++');
});

it('代码和链接中的示例保留原文，正文中已有的对象替换符不会变成引用', () => {
  const file = { key: '/notes/[a].md', title: 'notes/[a].md' };
  const name = referenceText(file);
  const text = `\uFFFC0\uFFFC \`${name}\` [${name}](https://example.org) ${name}`;
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(
    <ChatMarkdown {...messageMarkdown(text, matchReferenceTokens(text, [file]))} />,
  );
  expect(root.querySelector('p')?.textContent).toBe(`\uFFFC0\uFFFC ${name} ${name} [a].md`);
  expect(root.querySelectorAll('[title="/notes/[a].md"]')).toHaveLength(1);
});

it('相邻两条消息各自渲染同名文件和不同会话，不复用上一条的引用路径', () => {
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(
    <>
      {['a', 'b'].map((key) => {
        const options = [
          { key: `/${key}/notes 1.md`, title: 'notes 1.md' },
          { key, title: `笔记， ${key}`, kind: 'session' as const },
        ];
        const text = `阅读“@notes 1.md”，参考“#笔记， ${key}”。`;
        return (
          <ChatMarkdown key={key} {...messageMarkdown(text, matchReferenceTokens(text, options))} />
        );
      })}
    </>,
  );
  expect([...root.querySelectorAll('p [title]')].map((el) => el.getAttribute('title'))).toEqual([
    '/a/notes 1.md',
    'a',
    '/b/notes 1.md',
    'b',
  ]);
});
