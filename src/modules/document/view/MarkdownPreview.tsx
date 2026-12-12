import type { ComponentProps, RefObject } from 'react';
import { createContext, useContext } from 'react';
import type { Root, Table, TableCell } from 'mdast';
import remarkFrontmatter from 'remark-frontmatter';
import {
  defaultRehypePlugins,
  defaultRemarkPlugins,
  defaultUrlTransform,
  type UrlTransform,
} from 'streamdown';
import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { cn } from '../../../ui/lib/cn';
import { Markdown, codeBlockStyles } from './markdown';
import { scrollFractionOf } from './view-memory';

const ImageResolver = createContext<(src: string, alt: string) => string | null>((src) => src);

function PreviewImage({
  src,
  alt,
  node: _node,
  ...props
}: ComponentProps<'img'> & { node?: unknown }) {
  const resolveImage = useContext(ImageResolver);
  const resolved = typeof src === 'string' ? resolveImage(src, alt ?? '') : null;
  const allowed =
    resolved &&
    /^(https?:\/\/|dela-resource:\/\/|data:image\/(?:png|jpe?g|gif|webp);base64,)/i.test(resolved);
  return (
    <img
      {...props}
      src={allowed ? resolved : undefined}
      alt={alt ?? ''}
      loading="lazy"
      referrerPolicy="no-referrer"
    />
  );
}

const components = { img: PreviewImage };

function remarkFrontmatterTable() {
  return (tree: Root) => {
    const frontmatter = tree.children[0];
    if (frontmatter?.type !== 'yaml') return;

    const document = parseDocument(frontmatter.value);
    if (document.errors.length || document.warnings.length || !isMap(document.contents)) {
      tree.children[0] = { type: 'code', lang: 'yaml', value: frontmatter.value };
      return;
    }

    const rows: [string, string][] = [];
    const collect = (value: unknown, path: string) => {
      if (isMap(value) && value.items.length) {
        for (const item of value.items) {
          const key = String(isScalar(item.key) ? item.key.value : item.key);
          collect(item.value, path ? `${path}.${key}` : key);
        }
      } else if (isSeq(value) && value.items.length) {
        value.items.forEach((item, index) => collect(item, `${path}[${index}]`));
      } else {
        rows.push([
          path,
          isScalar(value)
            ? String(value.value ?? 'null')
            : isMap(value)
              ? '{}'
              : isSeq(value)
                ? '[]'
                : String(value ?? 'null'),
        ]);
      }
    };
    collect(document.contents, '');

    const table: Table = {
      type: 'table',
      children: [['property', 'value'], ...rows].map((row) => ({
        type: 'tableRow',
        children: row.map((value): TableCell => ({
          type: 'tableCell',
          children: value
            .split('\n')
            .flatMap((line, index) =>
              index === 0
                ? [{ type: 'text', value: line }]
                : [{ type: 'break' }, { type: 'text', value: line }],
            ),
        })),
      })),
    };
    tree.children[0] = table;
  };
}

const previewRemarkPlugins = [
  ...Object.values(defaultRemarkPlugins),
  remarkFrontmatter,
  remarkFrontmatterTable,
];
// 保留 HTML 清洗；图片先交给调用方解析本地路径，再由 PreviewImage 检查实际加载地址。
const previewPlugins = Object.entries(defaultRehypePlugins)
  .filter(([name]) => name !== 'harden')
  .map(([name, plugin]): (typeof defaultRehypePlugins)[string] => {
    if (name !== 'sanitize' || !Array.isArray(plugin)) return plugin;
    const [sanitize, schema] = plugin;
    return [sanitize, { ...schema, protocols: { ...schema.protocols, src: undefined } }];
  });
const previewUrl: UrlTransform = (url, key, node) =>
  key === 'src' ? url : defaultUrlTransform(url, key, node);

export function MarkdownPreview({
  text,
  resolveImage,
  initialScroll,
  onScroll,
  className,
  scrollerRef,
}: {
  text: string;
  resolveImage: (src: string, alt: string) => string | null;
  initialScroll: (scroller: HTMLDivElement) => number;
  onScroll: (top: number, fraction: number) => void;
  className?: string;
  scrollerRef?: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      className={cn('min-h-0 flex-1 overflow-auto', className)}
      ref={(element) => {
        if (scrollerRef) scrollerRef.current = element;
        if (element) element.scrollTop = initialScroll(element);
      }}
      onScroll={(event) =>
        onScroll(event.currentTarget.scrollTop, scrollFractionOf(event.currentTarget))
      }
    >
      <article
        aria-label="Markdown 只读预览"
        className="mx-auto max-w-4xl px-6 py-6 font-sans text-sm leading-relaxed text-ink"
      >
        <ImageResolver value={resolveImage}>
          <Markdown
            components={components}
            controls={{
              code: { copy: true, download: false },
              image: false,
              mermaid: { copy: false, download: false },
              table: false,
            }}
            rehypePlugins={previewPlugins}
            remarkPlugins={previewRemarkPlugins}
            urlTransform={previewUrl}
            className={cn(
              'space-y-4 [&_h1]:mt-4 [&_h1]:mb-6 [&_h1]:text-3xl [&_h1]:font-semibold [&_h2]:mt-8 [&_h2]:text-2xl [&_h2]:font-semibold [&_h3]:mt-6 [&_h3]:text-xl [&_h3]:font-semibold [&_p]:leading-relaxed [&_a]:text-accent-ink [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-line-strong [&_blockquote]:pl-4 [&_blockquote]:text-ink-3 [&_code]:font-mono [&_pre]:overflow-x-auto [&_img]:max-w-full [&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden',
              codeBlockStyles,
            )}
          >
            {text}
          </Markdown>
        </ImageResolver>
      </article>
    </div>
  );
}
