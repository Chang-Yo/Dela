import type { ComponentProps, RefObject } from 'react';
import { createContext, useContext, useRef } from 'react';
import { Info, Lightbulb, MessageSquareWarning, OctagonAlert, TriangleAlert } from 'lucide-react';
import { visit } from 'unist-util-visit';
import type { Root, Table, TableCell } from 'mdast';
import remarkFrontmatter from 'remark-frontmatter';
import {
  defaultComponents,
  defaultRehypePlugins,
  defaultRemarkPlugins,
  defaultUrlTransform,
  type ExtraProps,
  type UrlTransform,
} from 'streamdown';
import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { Checkbox } from '../../../ui/checkbox';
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

function PreviewImage({
  src,
  alt,
  node: _node,
  ...props
}: ComponentProps<'img'> & { node?: unknown }) {
  const { resolveImage } = useContext(PreviewContext);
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

function PreviewLink(props: ComponentProps<typeof defaultComponents.a>) {
  const { onAnchor, onOpenFile } = useContext(PreviewContext);
  const { href, children, title } = props;
  if (!href) return <>{children}</>;
  if (href.startsWith('//') || (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^file:/i.test(href)))
    return <defaultComponents.a {...props} />;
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
      className="inline cursor-pointer wrap-anywhere text-left font-medium text-accent-ink underline"
      title={title ?? href}
      onClick={follow}
    >
      {children}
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
  a: PreviewLink,
  blockquote: PreviewQuote,
  li: PreviewListItem,
  input: PreviewCheckbox,
};

function remarkPreviewLinks() {
  return (tree: Root) => {
    // 在 URL 清洗前将 Windows 盘符转换为文件 URL，以免被当作未知协议。
    visit(tree, ['link', 'definition'], (node) => {
      if ((node.type === 'link' || node.type === 'definition') && /^[a-z]:[\\/]/i.test(node.url))
        node.url = 'file:///' + node.url.replaceAll('\\', '/');
    });
  };
}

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
  remarkPreviewLinks,
  remarkAlerts,
];
// 保留 HTML 清洗；图片先交给调用方解析本地路径，再由 PreviewImage 检查实际加载地址。
const previewPlugins = Object.entries(defaultRehypePlugins)
  .filter(([name]) => name !== 'harden')
  .map(([name, plugin]): (typeof defaultRehypePlugins)[string] => {
    if (name !== 'sanitize' || !Array.isArray(plugin)) return plugin;
    const [sanitize, schema] = plugin;
    return [
      sanitize,
      {
        ...schema,
        attributes: {
          ...schema.attributes,
          blockquote: [...schema.attributes.blockquote, 'dataAlert'],
        },
        protocols: {
          ...schema.protocols,
          href: [...schema.protocols.href, 'file'],
          src: undefined,
        },
      },
    ];
  });
const previewUrl: UrlTransform = (url, key, node) =>
  key === 'src' ? url : defaultUrlTransform(url, key, node);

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
      className={cn('min-h-0 flex-1 overflow-auto', className)}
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
            urlTransform={previewUrl}
            className={cn(
              'space-y-4 [&_h1]:mt-4 [&_h1]:mb-6 [&_h1]:text-3xl [&_h1]:font-semibold [&_h2]:mt-8 [&_h2]:text-2xl [&_h2]:font-semibold [&_h3]:mt-6 [&_h3]:text-xl [&_h3]:font-semibold [&_p]:leading-relaxed [&_a]:text-accent-ink [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-line-strong [&_blockquote]:pl-4 [&_blockquote]:text-ink-3 [&_code]:font-mono [&_pre]:overflow-x-auto [&_img]:max-w-full [&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden',
              codeBlockStyles,
              '[&_[data-streamdown=code-block]>div:nth-child(2)]:sticky [&_[data-streamdown=code-block]>div:nth-child(2)]:h-8 [&_[data-streamdown=code-block]>div:nth-child(2)]:self-end [&_[data-streamdown=code-block-actions]]:opacity-100',
            )}
          >
            {text}
          </Markdown>
        </PreviewContext>
      </article>
    </div>
  );
}
