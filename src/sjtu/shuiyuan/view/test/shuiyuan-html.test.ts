// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { htmlFrameDocument } from '../../../../ui/lib/html-frame-document';
import { shuiyuanFrame } from '../shuiyuan-html';

const upload = 'https://shuiyuan.sjtu.edu.cn/secure-uploads';
const render = (html: string) =>
  new DOMParser().parseFromString(
    htmlFrameDocument(html, { ...shuiyuanFrame(false), rootSize: 16 }),
    'text/html',
  );

it('shows the lightbox original instead of the optimized thumbnail', () => {
  const doc = render(
    `<div class="lightbox-wrapper"><a class="lightbox" href="${upload}/original/4X/a/b/c/abc.jpeg">` +
      `<img src="${upload}/optimized/4X/a/b/c/abc_2_690x432.jpeg" width="690" height="432"` +
      ` srcset="${upload}/optimized/4X/a/b/c/abc_2_1035x648.jpeg 1.5x"></a></div>` +
      `<p><img src="${upload}/original/4X/d/e/f/small.png"></p>`,
  );
  const policy = doc.querySelector<HTMLMetaElement>(
    'meta[http-equiv="Content-Security-Policy"]',
  )!.content;
  const imageSources = policy
    .split(';')
    .find((rule) => rule.trimStart().startsWith('img-src '))!
    .trim()
    .split(/\s+/);
  expect(imageSources).toContain('dela-resource://shuiyuan');
  expect(imageSources).not.toContain('dela-resource:');
  const [lightboxed, plain] = doc.querySelectorAll('img');
  expect(lightboxed!.getAttribute('src')).toBe(
    'dela-resource://shuiyuan/secure-uploads/original/4X/a/b/c/abc.jpeg',
  );
  expect(lightboxed!.hasAttribute('srcset')).toBe(false);
  expect(plain!.getAttribute('src')).toBe(
    'dela-resource://shuiyuan/secure-uploads/original/4X/d/e/f/small.png',
  );
});

it('discards private snapshot URLs in forum HTML', () => {
  const doc = render('<img src="dela-resource://shuiyuan-snapshot/42/a.jpg">');
  expect(doc.querySelector('[src^="dela-resource://shuiyuan-snapshot"]')).toBeNull();
});
