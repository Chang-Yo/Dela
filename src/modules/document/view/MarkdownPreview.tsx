import type { ComponentProps, RefObject } from 'react';
import { createContext, useContext, useRef, useState } from 'react';
import {
  ImageOff,
  Info,
  Lightbulb,
  MessageSquareWarning,
  OctagonAlert,
  TriangleAlert,
} from 'lucide-react';
import { parseSrcset, stringifySrcset } from 'srcset';
import { visit } from 'unist-util-visit';
import type { Root, Table, TableCell } from 'mdast';
import remarkFrontmatter from 'remark-frontmatter';
import {
  defaultComponents,
  defaultRehypePlugins,
  defaultRemarkPlugins,
  type ExtraProps,
} from 'streamdown';
import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { Checkbox } from '../../../ui/checkbox';
import { openLightbox } from '../../../ui/lightbox';
import { cn } from '../../../ui/lib/cn';
import { showToast } from '../../../ui/toast';
import { errorMessage } from '../../../core/protocol/contract';
import { markdownAnchorTop } from './DocumentOutline';
import { Markdown, codeBlockStyles } from './markdown';
import { rememberDocumentView, scrollFractionOf, useDocumentViews } from './view-memory';

type PreviewResources = {
  text: string;
  onChange?: (text: string) => void;
  resolveImage: (src: string, alt: string) => string | null;
  onOpenFile?: (href: string, fragment?: string) => Promise<void>;
};

const PreviewContext = createContext<PreviewResources & { onAnchor: (fragment: string) => void }>({
  text: '',
  resolveImage: (src) => src,
  onAnchor: () => {},
});

// Markdown 生成的复选框没有原文位置，位置在所属列表项上。
const TaskStart = createContext<number | undefined>(undefined);

function PreviewListItem(props: ComponentProps<typeof defaultComponents.li>) {
  const item = <defaultComponents.li {...props} />;
  if (props.className !== 'task-list-item') return item;
  return <TaskStart value={props.node?.position?.start.offset}>{item}</TaskStart>;
}

function PreviewCheckbox({ node, ...props }: ComponentProps<'input'> & ExtraProps) {
  const { text, onChange } = useContext(PreviewContext);
  const start = useContext(TaskStart);
  // 原文中直接写入的 HTML input 有自己的位置，始终保留只读。
  if (!onChange || start === undefined || node?.position) return <input {...props} disabled />;
  const marker = text.indexOf('[', start);
  if (marker < 0 || !/^\[[ xX]\]$/.test(text.slice(marker, marker + 3)))
    return <input {...props} disabled />;
  const label = text
    .slice(marker + 3)
    .split('\n', 1)[0]
    ?.trim();
  return (
    <Checkbox
      className="inline-grid cursor-pointer align-middle"
      aria-label={label || '待办事项'}
      checked={props.checked ?? false}
      onCheckedChange={(checked) =>
        onChange(text.slice(0, marker + 1) + (checked ? 'x' : ' ') + text.slice(marker + 2))
      }
    />
  );
}

const InsideLink = createContext(false);

const assetUrlPattern =
  /^(https?:\/\/|dela-resource:\/\/|data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,)/i;

function useAssetUrl() {
  const { resolveImage } = useContext(PreviewContext);
  return (input: string, alt = '') => {
    const src = input.trim();
    // 应用内部的资源地址只能由调用方根据文档身份生成。
    if (!src || /^dela-resource:/i.test(src) || /[\t\r\n]/.test(src)) return;
    const url = resolveImage(src.startsWith('//') ? 'https:' + src : src, alt);
    if (url && assetUrlPattern.test(url)) return url;
  };
}

function useImageSources(srcSet?: string, alt = '') {
  const resolveAsset = useAssetUrl();
  const resolve = (input: string) => resolveAsset(input, alt);
  if (!srcSet) return { resolve };
  const candidates = parseSrcset(srcSet).flatMap((candidate) => {
    const url = resolve(candidate.url);
    return url ? [{ ...candidate, url }] : [];
  });
  return { resolve, srcSet: candidates.length ? stringifySrcset(candidates) : undefined };
}

function PreviewSource({
  src,
  srcSet,
  node: _node,
  ...props
}: ComponentProps<'source'> & ExtraProps) {
  const images = useImageSources(srcSet);
  if (typeof src === 'string') {
    const resolved = images.resolve(src);
    return resolved ? <source {...props} src={resolved} /> : null;
  }
  return images.srcSet ? <source {...props} srcSet={images.srcSet} /> : null;
}

function PreviewImage({
  src,
  alt = '',
  srcSet,
  node: _node,
  ...props
}: ComponentProps<'img'> & ExtraProps) {
  const images = useImageSources(srcSet, alt);
  const resolved = typeof src === 'string' ? images.resolve(src) : undefined;
  const linked = useContext(InsideLink);
  const [failed, setFailed] = useState<string>();
  const address = resolved ?? images.srcSet;
  if (address && failed === address) {
    const label = (
      <>
        <ImageOff aria-hidden className="size-4" />
        {alt || '图片加载失败'}
      </>
    );
    return linked ? (
      <span className="inline-flex items-center gap-1">{label}</span>
    ) : (
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded-control bg-inset px-2 py-1 text-xs text-ink-2 hover:bg-hover"
        title={typeof src === 'string' ? src : undefined}
        onClick={() => setFailed(undefined)}
      >
        {label} · 重试
      </button>
    );
  }
  const zoomable = !linked && !!address;
  return (
    <img
      {...props}
      srcSet={images.srcSet}
      src={resolved}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className={cn(
        'inline-block max-w-full object-contain align-middle',
        zoomable && 'cursor-zoom-in',
      )}
      onError={() => setFailed(address)}
      role={zoomable ? 'button' : undefined}
      tabIndex={zoomable ? 0 : undefined}
      aria-label={zoomable ? alt || '查看原图' : undefined}
      onClick={
        zoomable
          ? (event) => openLightbox(event.currentTarget.currentSrc || event.currentTarget.src, alt)
          : undefined
      }
      onKeyDown={
        zoomable
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.currentTarget.click();
              }
            }
          : undefined
      }
    />
  );
}

function PreviewAudio({ src, node: _node, ...props }: ComponentProps<'audio'> & ExtraProps) {
  const resolve = useAssetUrl();
  const resolved = typeof src === 'string' ? resolve(src) : undefined;
  return <audio {...props} src={resolved} />;
}

function PreviewVideo({ src, node: _node, ...props }: ComponentProps<'video'> & ExtraProps) {
  const resolve = useAssetUrl();
  const resolved = typeof src === 'string' ? resolve(src) : undefined;
  return <video {...props} src={resolved} className={cn('max-w-full', props.className)} />;
}

function PreviewLink(props: ComponentProps<typeof defaultComponents.a>) {
  const { onAnchor, onOpenFile } = useContext(PreviewContext);
  const { href, children, title } = props;
  if (!href) return <span id={props.id}>{children}</span>;
  const content = <InsideLink value>{children}</InsideLink>;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^file:/i.test(href))
    return <defaultComponents.a {...props}>{content}</defaultComponents.a>;
  if (!onOpenFile && !href.startsWith('#')) return <>{children}</>;
  const follow = async () => {
    try {
      const hash = href.indexOf('#');
      const path = (hash < 0 ? href : href.slice(0, hash)).split('?')[0]!;
      const fragment = hash < 0 ? undefined : decodeURIComponent(href.slice(hash + 1));
      if (path) await onOpenFile?.(path, fragment);
      else onAnchor(fragment ?? '');
    } catch (cause) {
      showToast({ variant: 'error', title: '无法打开文档链接', description: errorMessage(cause) });
    }
  };
  return (
    <button
      id={props.id}
      type="button"
      role="link"
      data-streamdown="link"
      className="inline cursor-pointer wrap-anywhere text-left font-medium underline"
      title={title ?? href}
      onClick={follow}
    >
      {content}
    </button>
  );
}

const alerts = {
  NOTE: { title: 'Note', icon: Info, tone: 'text-accent-ink' },
  TIP: { title: 'Tip', icon: Lightbulb, tone: 'text-success' },
  IMPORTANT: { title: 'Important', icon: MessageSquareWarning, tone: 'text-important' },
  WARNING: { title: 'Warning', icon: TriangleAlert, tone: 'text-warning' },
  CAUTION: { title: 'Caution', icon: OctagonAlert, tone: 'text-danger' },
};

function PreviewQuote(
  props: ComponentProps<typeof defaultComponents.blockquote> & { 'data-alert'?: string },
) {
  const type = props['data-alert'];
  if (!type || !Object.hasOwn(alerts, type)) return <defaultComponents.blockquote {...props} />;
  const { title, icon: Icon, tone } = alerts[type as keyof typeof alerts];
  return (
    <aside className={cn('space-y-2 border-l-4 border-current px-4 py-2', tone)}>
      <div className="flex items-center gap-2 font-semibold">
        <Icon aria-hidden className="size-4" />
        {title}
      </div>
      <div className="space-y-3 text-ink">{props.children}</div>
    </aside>
  );
}

const components = {
  img: PreviewImage,
  source: PreviewSource,
  audio: PreviewAudio,
  video: PreviewVideo,
  a: PreviewLink,
  blockquote: PreviewQuote,
  li: PreviewListItem,
  input: PreviewCheckbox,
};

function remarkAlerts() {
  return (tree: Root) => {
    for (const quote of tree.children) {
      if (quote.type !== 'blockquote') continue;
      const paragraph = quote.children[0];
      if (paragraph?.type !== 'paragraph') continue;
      const first = paragraph.children[0];
      if (first?.type !== 'text') continue;
      const marker = /^\[!(\w+)\][ \t]*(?:\r?\n|$)/.exec(first.value);
      const type = marker?.[1]?.toUpperCase();
      if (!marker || !type || !Object.hasOwn(alerts, type)) continue;
      quote.data = { hProperties: { dataAlert: type } };
      first.value = first.value.slice(marker[0].length);
      if (!first.value) {
        paragraph.children.shift();
        if (paragraph.children[0]?.type === 'break') paragraph.children.shift();
        if (!paragraph.children.length) quote.children.shift();
      }
    }
  };
}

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
  remarkAlerts,
];

const previewStyles = [
  'color',
  'backgroundColor',
  'fontSize',
  'fontStyle',
  'fontWeight',
  'textAlign',
  'textDecorationLine',
  'verticalAlign',
  'whiteSpace',
  'width',
  'height',
  'maxWidth',
  'maxHeight',
  'borderRadius',
] as const;

type HtmlElement = NonNullable<ExtraProps['node']>;

// 尺寸标记只作用于紧邻的图片，其他花括号和代码示例按原文保留。
function applyImageSize(image: HtmlElement, after?: HtmlElement['children'][number]) {
  if (after?.type !== 'text') return;
  const spec = /^\{([^{}\n]+)\}/.exec(after.value);
  if (!spec) return;
  const sizes = spec[1]!
    .trim()
    .split(/\s+/)
    .map((pair) => /^(width|height)=(["']?)(\d+(?:\.\d+)?(?:px|%)?)\2$/i.exec(pair));
  if (!sizes.every((match) => match !== null)) return;
  for (const size of sizes) image.properties[size[1]!.toLowerCase()] = size[3]!.replace(/px$/i, '');
  after.value = after.value.slice(spec[0].length);
}

function rehypePreviewHtml() {
  return (tree: { type: 'root'; children: HtmlElement['children'] }) => {
    visit(tree, 'element', (node, index, parent) => {
      const { tagName, properties } = node;
      if (tagName === 'a') {
        if (properties.name && !properties.id) properties.id = properties.name;
        if (typeof properties.href === 'string') {
          const href = properties.href.trim();
          if (href.startsWith('//')) properties.href = 'https:' + href;
          else if (/^[a-z]:(?:[\\/]|%5c)/i.test(href))
            properties.href = 'file:///' + href.replace(/\\|%5c/gi, '/');
          else properties.href = href;
        }
      }

      if (tagName === 'img' && index !== undefined)
        applyImageSize(node, parent?.children[index + 1]);

      if (/^h[1-6]$/.test(tagName) && !properties.id) {
        const last = node.children.at(-1);
        if (last?.type === 'text') {
          const anchor = /\s+\{#([^\s{}]+)\}\s*$/.exec(last.value);
          if (anchor) {
            properties.id = anchor[1]!;
            last.value = last.value.slice(0, anchor.index);
          }
        }
      }

      if (properties.style || properties.vAlign || (tagName === 'img' && properties.height)) {
        const css = document.createElement('span').style;
        const safe = document.createElement('span').style;
        css.cssText = String(properties.style ?? '');
        if (!css.verticalAlign && properties.vAlign) css.verticalAlign = String(properties.vAlign);
        if (tagName === 'img' && !css.height && properties.height)
          css.height = String(properties.height).replace(/^(\d+(?:\.\d+)?)$/, '$1px');
        for (const key of previewStyles) {
          const value = css[key];
          if (value && !/[;{}\\]|url\s*\(/i.test(value)) safe[key] = value;
        }
        properties.style = safe.cssText;
        delete properties.vAlign;
      }
    });
  };
}

const previewPlugins = Object.entries(defaultRehypePlugins)
  .filter(([name]) => name !== 'harden')
  .flatMap(([name, plugin]): (typeof defaultRehypePlugins)[string][] => {
    if (name !== 'sanitize' || !Array.isArray(plugin)) return [plugin];
    const [sanitize, schema] = plugin;
    return [
      rehypePreviewHtml,
      [
        sanitize,
        {
          ...schema,
          clobberPrefix: 'user-content-',
          tagNames: [
            ...schema.tagNames,
            'abbr',
            'article',
            'aside',
            'audio',
            'bdi',
            'bdo',
            'caption',
            'center',
            'cite',
            'col',
            'colgroup',
            'dfn',
            'figcaption',
            'figure',
            'font',
            'footer',
            'header',
            'mark',
            'small',
            'time',
            'u',
            'video',
            'wbr',
          ],
          strip: [...schema.strip, 'style', 'iframe', 'object', 'template'],
          ancestors: { ...schema.ancestors, source: ['picture', 'video', 'audio'] },
          attributes: {
            ...schema.attributes,
            '*': [...schema.attributes['*'], 'style'],
            blockquote: [...schema.attributes.blockquote, 'dataAlert'],
            img: [...schema.attributes.img, 'srcSet', 'sizes'],
            source: ['src', 'srcSet', 'sizes', 'type'],
            audio: ['src', 'controls', 'loop', 'muted', 'autoPlay', 'preload'],
            video: ['src', 'controls', 'loop', 'muted', 'autoPlay', 'preload', 'playsInline'],
          },
          protocols: {
            ...schema.protocols,
            href: [...schema.protocols.href, 'file'],
            src: undefined,
          },
        },
      ],
    ];
  });

export function MarkdownPreview({
  text,
  onChange,
  resolveImage,
  initialScroll,
  onScroll,
  className,
  scrollerRef,
  viewKey,
  onOpenFile,
}: PreviewResources & {
  initialScroll: (scroller: HTMLDivElement) => number;
  onScroll: (top: number, fraction: number) => void;
  className?: string;
  scrollerRef?: RefObject<HTMLDivElement | null>;
  viewKey?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const onAnchor = (fragment: string) => {
    if (root.current) root.current.scrollTop = markdownAnchorTop(root.current, fragment);
  };
  const pending = useDocumentViews((state) =>
    viewKey ? state.views[viewKey]?.pendingHeading : undefined,
  );
  return (
    <div
      key={viewKey}
      tabIndex={-1}
      className={cn('min-h-0 flex-1 overflow-auto scrollbar-gutter-stable', className)}
      style={{ overflowAnchor: 'none' }}
      ref={(element) => {
        if (scrollerRef) scrollerRef.current = element;
        if (!element) return;
        if (root.current !== element) {
          root.current = element;
          element.scrollTop = initialScroll(element);
        }
        if (viewKey && pending !== undefined) {
          element.scrollTop = markdownAnchorTop(element, pending);
          onScroll(element.scrollTop, scrollFractionOf(element));
          rememberDocumentView(viewKey, { pendingHeading: undefined });
        }
      }}
      onScroll={(event) =>
        onScroll(event.currentTarget.scrollTop, scrollFractionOf(event.currentTarget))
      }
    >
      <article
        aria-label={onChange ? 'Markdown 预览' : 'Markdown 只读预览'}
        className="mx-auto max-w-4xl px-6 py-6 font-sans text-sm leading-relaxed text-ink"
        onClickCapture={(event) => {
          // Chromium 在链接内拖选后仍会派发点击，保留选区供复制。
          if (!event.detail) return;
          const selection = window.getSelection();
          if (!selection || selection.isCollapsed) return;
          const link = (event.target as Element).closest('[data-streamdown="link"]');
          if (link && selection.getRangeAt(0).intersectsNode(link)) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <PreviewContext value={{ text, onChange, resolveImage, onOpenFile, onAnchor }}>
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
            skipHtml={false}
            className={cn(
              'space-y-4 [&_h1]:mt-4 [&_h1]:mb-6 [&_h1]:text-3xl [&_h1]:font-semibold [&_h2]:mt-8 [&_h2]:text-2xl [&_h2]:font-semibold [&_h3]:mt-6 [&_h3]:text-xl [&_h3]:font-semibold [&_p]:leading-relaxed [&_blockquote]:border-l-2 [&_blockquote]:border-line-strong [&_blockquote]:pl-4 [&_blockquote]:text-ink-3 [&_code]:font-mono [&_pre]:overflow-x-auto [&_img]:max-w-full [&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden',
              '[&_[data-streamdown=link]]:select-text [&_[data-streamdown=link]]:text-accent-ink',
              '[&_details]:space-y-3 [&_details]:rounded-card [&_details]:border [&_details]:px-4 [&_details]:py-3 [&_summary]:cursor-pointer [&_summary]:font-medium [&_summary]:select-none',
              '[&_figure]:text-center [&_figcaption]:mt-2 [&_figcaption]:text-xs [&_figcaption]:text-ink-3 [&_caption]:mb-2 [&_dt]:font-semibold [&_dd]:ml-5 [&_dd]:mb-2',
              '[&_th]:px-3 [&_td]:px-3 [&_table_a]:wrap-normal [&_table_button]:wrap-normal',
              '[&_kbd]:rounded-control [&_kbd]:border [&_kbd]:border-b-2 [&_kbd]:bg-inset [&_kbd]:px-1.5 [&_kbd]:py-0.5 [&_kbd]:font-mono [&_kbd]:text-xs [&_mark]:rounded-control [&_mark]:bg-warning-tint [&_mark]:px-1 [&_mark]:text-ink',
              codeBlockStyles,
            )}
          >
            {text}
          </Markdown>
        </PreviewContext>
      </article>
    </div>
  );
}
