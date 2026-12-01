// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { MarkdownPreview } from '../MarkdownPreview';

it('本地和上传图片经调用方解析，预览禁用修改与危险图片地址', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <MarkdownPreview
          text={
            '# 标题\n\n- [ ] 待办\n\n![本地](assets/p.png)\n\n![上传](upload://p.png)\n\n![危险](https://example.com/unsafe.png)\n\n![矢量](data:image/svg+xml;base64,PHN2Zy8+)\n\n![网页](data:text/html;base64,PGI+PC9iPg==)'
          }
          resolveImage={(src) =>
            src === 'assets/p.png' || src === 'upload://p.png'
              ? 'dela-resource://test/p.png'
              : src.startsWith('data:')
                ? src
                : 'javascript:alert(1)'
          }
          initialScroll={() => 0}
          onScroll={() => {}}
        />,
      ),
    );
    expect(container.querySelector('h1')?.textContent).toBe('标题');
    expect(container.querySelector<HTMLInputElement>('input[type=checkbox]')?.disabled).toBe(true);
    expect(container.querySelector('img[alt="本地"]')?.getAttribute('src')).toBe(
      'dela-resource://test/p.png',
    );
    expect(container.querySelector('img[alt="上传"]')?.getAttribute('src')).toBe(
      'dela-resource://test/p.png',
    );
    expect(container.querySelector('img[alt="危险"]')?.getAttribute('src')).toBeNull();
    expect(container.querySelector('img[alt="矢量"]')?.getAttribute('src')).toBeNull();
    expect(container.querySelector('img[alt="网页"]')?.getAttribute('src')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
