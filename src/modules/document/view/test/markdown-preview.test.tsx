// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { noteAssetUrl } from '../../../workspace/contract';
import { openLightbox } from '../../../../ui/lightbox';
import { MarkdownPreview } from '../MarkdownPreview';
import { SearchQuery } from '@codemirror/search';
import { markdownRanges } from '../markdown-find';

vi.mock('../../../../ui/lightbox', () => ({ openLightbox: vi.fn() }));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.clearAllMocks();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render(text: string, resolveImage = (src: string) => noteAssetUrl('note', src)) {
  const onOpenFile = vi.fn();
  await act(async () =>
    root.render(
      <MarkdownPreview
        text={text}
        resolveImage={resolveImage}
        initialScroll={() => 0}
        onScroll={() => {}}
        onOpenFile={onOpenFile}
      />,
    ),
  );
  return onOpenFile;
}

it('本地和上传图片经调用方解析，预览禁用修改与危险图片地址', async () => {
  await render(
    '# 标题\n\n- [ ] 待办\n\n![本地](assets/p.png)\n\n![上传](upload://p.png)\n\n![危险](https://example.com/unsafe.png)\n\n![矢量](data:image/svg+xml;base64,PHN2Zy8+)\n\n![网页](data:text/html;base64,PGI+PC9iPg==)',
    (src) =>
      src === 'assets/p.png' || src === 'upload://p.png'
        ? 'dela-resource://test/p.png'
        : src.startsWith('data:')
          ? src
          : 'javascript:alert(1)',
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
});

it('Markdown 和 HTML 共用图片路径解析，保留尺寸、响应式候选图和网络参数', async () => {
  await render(
    [
      '![本地](<D:\\data\\a b.png>){width="50%" height="120px"}',
      '',
      '![外链][web]',
      '',
      '[web]: //example.com/badge?a=b&c=2#x',
      '',
      '<figure style="text-align: right"><picture>',
      '<source media="(prefers-color-scheme: dark)" srcset="../dark.png 1x, /big.png 2x">',
      '<img src="file:///D:/a%20b.png" alt="图片" width="160" srcset="a.png 1x, //example.com/b.png 2x">',
      '</picture><figcaption>图注</figcaption></figure>',
    ].join('\n'),
  );
  const images = container.querySelectorAll('img');
  expect(images[0]?.getAttribute('src')).toBe(noteAssetUrl('note', 'D:%5Cdata%5Ca%20b.png'));
  expect(images[0]?.getAttribute('width')).toBe('50%');
  expect(images[0]?.getAttribute('height')).toBe('120');
  expect(container.textContent).not.toContain('{width');
  expect(images[1]?.getAttribute('src')).toBe('https://example.com/badge?a=b&c=2#x');
  expect(container.querySelector('figure')?.style.textAlign).toBe('right');
  expect(container.querySelector('figcaption')?.textContent).toBe('图注');
  expect(container.querySelector('picture source')?.getAttribute('srcset')).toBe(
    noteAssetUrl('note', '../dark.png') + ' 1x, ' + noteAssetUrl('note', '/big.png') + ' 2x',
  );
  expect(images[2]?.getAttribute('src')).toBe(noteAssetUrl('note', 'file:///D:/a%20b.png'));
  expect(images[2]?.srcset).toBe(
    noteAssetUrl('note', 'a.png') + ' 1x, https://example.com/b.png 2x',
  );
});

it('图片可重试和放大，含图片的链接仍按原目标跳转，锚点能展开折叠内容', async () => {
  const openFile = await render(
    [
      '[![目录](thumb.png)](docs/guide.md#章节) ![图](a.png)',
      '',
      '<a href="C:\\docs\\guide.md#章节">文件</a> <a href="#part">展开</a>',
      '',
      '<details><summary>标题</summary><a name="part"></a><mark>答案</mark></details>',
    ].join('\n'),
  );
  const [linked, regular] = container.querySelectorAll('img');
  await act(async () => linked!.click());
  expect(openFile).toHaveBeenCalledWith('docs/guide.md', '章节');
  expect(openLightbox).not.toHaveBeenCalled();
  await act(async () => regular!.dispatchEvent(new Event('error')));
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[title="a.png"]')!.click(),
  );
  await act(async () => container.querySelector<HTMLImageElement>('img[alt="图"]')!.click());
  expect(openLightbox).toHaveBeenCalledWith(noteAssetUrl('note', 'a.png'), '图');
  const links = container.querySelectorAll<HTMLElement>('[role=link]');
  await act(async () => links[1]!.click());
  expect(openFile).toHaveBeenCalledWith('file:///C:/docs/guide.md', '章节');
  await act(async () => links[2]!.click());
  expect(container.querySelector('details')?.open).toBe(true);
  expect(container.querySelector('mark')?.textContent).toBe('答案');
});

it('查找按预览正文跨加粗和链接匹配，包含折叠区，不把网址算作正文', async () => {
  await render(
    [
      '访问 **Dela** [官网](https://example.com/dela)',
      '',
      '访问 [Dela 官网](docs/guide.md)',
      '',
      '<details><summary>折叠</summary>访问 Dela 官网</details>',
    ].join('\n'),
  );
  const query = new SearchQuery({ search: '访问 dela 官网' });
  expect(markdownRanges(container, query).map((range) => range.toString())).toEqual([
    '访问 Dela 官网',
    '访问 Dela 官网',
    '访问 Dela 官网',
  ]);
  expect(markdownRanges(container, new SearchQuery({ search: 'example.com' }))).toHaveLength(0);
});

it('拖选链接中的几个字不会打开文件，仍可通过键盘激活链接', async () => {
  const openFile = await render('阅读[使用条款](docs/terms.md)');
  const link = container.querySelector<HTMLElement>('[role=link]')!;
  const text = link.firstChild!;
  const selection = window.getSelection()!;
  selection.setBaseAndExtent(text, 1, text, 3);
  await act(async () => {
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  });
  expect(selection.toString()).toBe('用条');
  expect(openFile).not.toHaveBeenCalled();
  await act(async () => link.click());
  expect(openFile).toHaveBeenCalledWith('docs/terms.md', undefined);
});

it.each([
  ['section', 'Section'],
  ['课堂笔记', '课堂笔记'],
])('笔记内链接 #%s 可按普通标题定位折叠章节', async (fragment, heading) => {
  await render(
    `[跳转](#${fragment})\n\n<details><summary>章节</summary>\n\n## ${heading}\n\n</details>`,
  );
  await act(async () => container.querySelector<HTMLElement>('[role=link]')!.click());
  expect(container.querySelector('details')?.open).toBe(true);
});

it('自定义标题锚点可定位折叠章节，代码里的示例按原样显示', async () => {
  await render(
    '[定位](#result)\n\n<details><summary>解答</summary>\n\n## 验证结果 {#result}\n\n`![](a.png){width=80}`\n\n</details>',
  );
  expect(container.querySelector('details h2')?.textContent).toBe('验证结果');
  expect(container.querySelector('code')?.textContent).toBe('![](a.png){width=80}');
  await act(async () => container.querySelector<HTMLElement>('[role=link]')!.click());
  expect(container.querySelector('details')?.open).toBe(true);
});

it('内嵌 HTML 不能执行脚本、覆盖界面或直接请求内部资源', async () => {
  await render(
    [
      '<script>alert(1)</script>',
      '<style>body { display: none }</style>',
      '<iframe src="https://example.com"></iframe>',
      '<div style="color: red; position:fixed; background-image:url(https://example.com/track)">',
      '<a href="javascript:alert(1)">点我</a>',
      '<img src="dela-resource://workspace/secret" onerror="alert()" srcset="file://host/a.png 1x, javascript:alert() 2x">',
      '<picture><source srcset="dela-resource://shuiyuan/private"><img src="data:text/html;base64,SGk="></picture>',
      '</div>',
    ].join('\n'),
  );
  expect(
    container.querySelector('script,style,iframe,[onerror],a[href],img[src],source[srcset]'),
  ).toBeNull();
  expect(container.querySelector('img')?.srcset).not.toContain('javascript:');
  const styled = container.querySelector<HTMLElement>('article div[style]')!;
  expect(styled.style.color).toBe('red');
  expect(styled.style.position).toBe('');
  expect(styled.style.backgroundImage).toBe('');
});

it('音视频与媒体 source 地址交给调用方解析，危险来源和内部地址不渲染', async () => {
  await render(
    [
      '<audio controls src="a.m4a" loop muted></audio>',
      '',
      '<video controls src="b.mp4" width="320" autoplay playsinline></video>',
      '',
      '<video><source src="c.mp4" type="video/mp4"><source src="w.webm" type="video/webm"></video>',
      '',
      '<audio controls src="javascript:alert(1)"></audio>',
      '',
      '<video controls src="dela-resource://workspace/private"></video>',
    ].join('\n'),
    (src) =>
      ['a.m4a', 'b.mp4', 'c.mp4', 'w.webm'].includes(src)
        ? noteAssetUrl('note', src)
        : 'javascript:alert(1)',
  );
  const audios = container.querySelectorAll<HTMLAudioElement>('audio');
  expect(audios[0]?.getAttribute('src')).toBe(noteAssetUrl('note', 'a.m4a'));
  expect(audios[0]?.controls).toBe(true);
  expect(audios[0]?.loop).toBe(true);
  expect(audios[0]?.muted).toBe(true);
  const videos = container.querySelectorAll<HTMLVideoElement>('video');
  expect(videos[0]?.getAttribute('src')).toBe(noteAssetUrl('note', 'b.mp4'));
  expect(videos[0]?.getAttribute('width')).toBe('320');
  expect(videos[0]?.autoplay).toBe(true);
  expect(videos[0]?.hasAttribute('playsinline')).toBe(true);
  const sources = videos[1]?.querySelectorAll('source');
  expect(sources?.[0]?.getAttribute('src')).toBe(noteAssetUrl('note', 'c.mp4'));
  expect(sources?.[0]?.getAttribute('type')).toBe('video/mp4');
  expect(sources?.[1]?.getAttribute('src')).toBe(noteAssetUrl('note', 'w.webm'));
  expect(audios[1]?.getAttribute('src')).toBeNull();
  expect(videos[2]?.getAttribute('src')).toBeNull();
});
