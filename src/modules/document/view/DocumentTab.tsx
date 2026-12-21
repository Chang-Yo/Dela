import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { DocumentFind } from '@dela/editor/DocumentFind';
import { MarkdownOutline } from '@dela/editor/DocumentOutline';
import { useQuery } from '@tanstack/react-query';
import { Copy } from 'lucide-react';

import { Button } from '@dela/ui/button';
import { Card } from '../../../ui/card';
import { HtmlFrame } from '../../../ui/html-frame';
import { showToast } from '@dela/ui/toast';
import { TextEditor } from '@dela/editor/TextEditor';
import { TextDocument } from '@dela/editor/TextDocument';
import { useDocumentDrafts } from './drafts';
import { workspaceClient } from '../../workspace/view';
import { useContentLoader, type LoadedDocument } from './loader';
import { documentScrollOf, documentViewKey, rememberDocumentView } from '@dela/editor/view-memory';
import { parseDocumentTabId } from './tab-id';
import { Spinner } from '@dela/ui/spinner';
import { errorMessage } from '@dela/platform/contract';
import type { TabId } from '@dela/platform/protocol/workbench';
import { DocumentToolbar, type DocumentToolbarSlots } from '@dela/editor/DocumentToolbar';
import { parseRemoteNodeId } from '../../workspace/contract';
import { MarkdownPreview } from '@dela/editor/MarkdownPreview';

const PdfReader = lazy(() =>
  import('./PdfReader').then((module) => ({ default: module.PdfReader })),
);
const OfficePreview = lazy(() =>
  import('./OfficePreview').then((module) => ({ default: module.OfficePreview })),
);
/** 模块资料使用其登记的阅读器；普通文件按格式选择显示组件。 */
export type DocumentPreviewBranch =
  | 'source'
  | 'html'
  | 'pdf'
  | 'image'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'text'
  | 'markdown'
  | 'binary';

function previewBranchOf(doc: LoadedDocument): DocumentPreviewBranch {
  if (doc.source) return 'source';
  const { format } = doc.content;
  if (format === 'markdown' && doc.content.large) return 'text';
  if (
    format === 'html' ||
    format === 'pdf' ||
    format === 'image' ||
    format === 'docx' ||
    format === 'xlsx' ||
    format === 'pptx' ||
    format === 'markdown' ||
    format === 'binary'
  )
    return format;
  return 'text';
}

export function DocumentTab({ tabId, groupId }: { tabId: TabId; groupId: string }) {
  const loader = useContentLoader();
  const markdownRef = useRef<HTMLDivElement | null>(null);
  const [editor, setEditor] = useState<EditorView | null>(null);
  const target = parseDocumentTabId(tabId);
  const entryId = target && 'entryId' in target ? target.entryId : null;
  const query = useQuery<LoadedDocument>({
    queryKey: ['preview', tabId],
    queryFn: async ({ client, queryKey }) => {
      const drafts = useDocumentDrafts.getState();
      const cached = entryId ? drafts.drafts[entryId] : undefined;
      if (entryId && cached) {
        await drafts.load(entryId, 'refresh');
        return { content: (useDocumentDrafts.getState().drafts[entryId] ?? cached).content };
      }
      const loaded = await loader.loadDocument(tabId);
      const { content } = loaded;
      const skipMarkdown = content.format === 'markdown' && content.large;
      // 桌面端读取无法中止。切换标签时复用正在读取的文件，只给仍打开的文档提示。
      if (
        (content.truncated || content.disableHighlighting || skipMarkdown) &&
        client.getQueryCache().find({ queryKey, type: 'active' })
      ) {
        let title = '文件较大，已关闭语法高亮';
        if (skipMarkdown)
          title = content.disableHighlighting
            ? '文件较大，已关闭语法高亮和 Markdown 预览'
            : '文件较大，已关闭 Markdown 预览';
        showToast({
          variant: 'warning',
          title: content.truncated ? '远端文件未完整读取' : title,
          description: content.truncated ? '仅显示开头。请重新载入后再编辑。' : undefined,
        });
      }
      return loaded;
    },
    enabled: target !== null,
    initialData: () => {
      const draft = entryId ? useDocumentDrafts.getState().drafts[entryId] : undefined;
      return draft ? { content: draft.content } : undefined;
    },
    gcTime: 0,
  });
  const doc = query.data;
  const textFile =
    entryId !== null &&
    !doc?.source &&
    doc?.content.revision !== undefined &&
    (doc?.content.format === 'text' || doc?.content.format === 'markdown');
  const error = query.isError && !doc && !query.isFetching ? errorMessage(query.error) : null;
  const scrollKey = documentViewKey(tabId, groupId);
  const initialScroll = () => documentScrollOf(scrollKey);
  const onScroll = (top: number) => rememberDocumentView(scrollKey, { scroll: { top } });

  const load = () =>
    void query.refetch().then((result) => {
      if (result.isError && result.data)
        showToast({
          variant: 'error',
          title: '重新读取文件失败',
          description: errorMessage(result.error),
        });
    });

  const watchesDisk = doc?.watchesDisk === true && !textFile;
  const reloadOnFocus = useEffectEvent(load);
  useEffect(() => {
    if (!watchesDisk) return;
    const onFocus = () => reloadOnFocus();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [watchesDisk]);

  const content = doc?.content;

  if (!target)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6 text-sm text-ink-3">
        无效的预览标签：{tabId}
      </div>
    );
  if (!doc || !content)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6 text-sm text-ink-3">
        {error ? (
          <div role="alert" className="min-w-0">
            <p className="break-words">{error}</p>
            <Button variant="ghost" onClick={() => load()}>
              重试
            </Button>
          </div>
        ) : (
          <>
            <Spinner className="mr-2" />
            正在打开…
          </>
        )}
      </div>
    );

  if (textFile)
    return <TextDocument entryId={entryId!} groupId={groupId} initialContent={content} />;

  const branch = previewBranchOf(doc);
  const SourceDocument = doc.source?.document;
  const bytes = content.bytes;
  const openLink = (url: string) => loader.openLink(url);
  const openInFolder =
    entryId && !parseRemoteNodeId(entryId)
      ? () => {
          void workspaceClient.openLocal(entryId).catch((cause) =>
            showToast({
              variant: 'error',
              title: '打开所在文件夹失败',
              description: errorMessage(cause),
            }),
          );
        }
      : undefined;
  const copyTool =
    content.text !== undefined ? (
      <Button
        size="icon-sm"
        variant="ghost"
        title="复制全文"
        aria-label="复制全文"
        onClick={() =>
          void navigator.clipboard.writeText(content.text!).catch((cause) =>
            showToast({
              variant: 'error',
              title: '复制失败',
              description: errorMessage(cause),
            }),
          )
        }
      >
        <Copy />
      </Button>
    ) : null;
  const toolbar = ({ tools, ...slots }: DocumentToolbarSlots = {}) => (
    <DocumentToolbar
      {...slots}
      tools={
        <>
          {tools}
          {copyTool}
        </>
      }
      onOpenInFolder={openInFolder}
      onReload={load}
    />
  );

  return (
    <section
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      aria-label={`文档：${content.title}`}
    >
      {branch !== 'source' &&
        branch !== 'pdf' &&
        branch !== 'docx' &&
        branch !== 'xlsx' &&
        branch !== 'pptx' &&
        toolbar({
          items: branch === 'markdown' && <MarkdownOutline rootRef={markdownRef} />,
          find: (branch === 'markdown' || branch === 'text') && (
            <DocumentFind
              groupId={groupId}
              editor={editor}
              root={branch === 'markdown' ? markdownRef : undefined}
            />
          ),
        })}
      {SourceDocument && (
        <SourceDocument
          content={content}
          navigate={loader.navigate}
          onReload={load}
          sourceId={doc.source!.id}
        />
      )}
      {branch === 'html' && (
        <Card className="min-h-0 flex-1">
          {/* 相对地址按资料自己的来源地址补全；本地/导入条目（watchesDisk）没有来源，一律剥除。 */}
          <HtmlFrame
            baseUrl={doc.watchesDisk ? undefined : content.url || undefined}
            className="bg-paper"
            fill
            html={content.text ?? ''}
            initialScroll={initialScroll}
            onLink={openLink}
            onScroll={onScroll}
            title={content.title}
          />
        </Card>
      )}
      {branch === 'pdf' &&
        (content.previewUrl ? (
          <Suspense fallback={<p className="p-4 text-sm text-ink-3">正在加载阅读器…</p>}>
            <PdfReader
              groupId={groupId}
              key={content.previewUrl}
              url={content.previewUrl}
              title={content.title}
              entryId={entryId ?? undefined}
              initialScroll={initialScroll}
              onScroll={onScroll}
              toolbar={toolbar}
            />
          </Suspense>
        ) : (
          <p className="p-4 text-sm text-ink-3">正在准备预览…</p>
        ))}
      {branch === 'image' && (
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {bytes && (
            <img
              alt={content.title}
              className="max-w-full"
              ref={(image) => {
                if (!image) return;
                const url = URL.createObjectURL(
                  new Blob([new Uint8Array(bytes)], { type: content.mime }),
                );
                image.src = url;
                return () => URL.revokeObjectURL(url);
              }}
            />
          )}
        </div>
      )}
      {(branch === 'docx' || branch === 'xlsx' || branch === 'pptx') &&
        (content.previewUrl ? (
          <Suspense fallback={<p className="p-4 text-sm text-ink-3">正在加载预览…</p>}>
            <OfficePreview
              key={content.previewUrl}
              url={content.previewUrl}
              kind={branch}
              toolbar={toolbar}
            />
          </Suspense>
        ) : (
          <p className="p-4 text-sm text-ink-3">正在准备预览…</p>
        ))}
      {branch === 'binary' && (
        <p className="p-6 text-sm text-ink-3">
          这个文件不是 UTF-8 文本或体积过大，无法内嵌预览，请下载文件或用默认程序打开。
        </p>
      )}
      {branch === 'text' && (
        <TextEditor
          onView={setEditor}
          readOnly
          disableHighlighting={content.disableHighlighting}
          ariaLabel="文件只读预览"
          onChange={() => {}}
          onSave={() => {}}
          saveOnBlur={false}
          value={content.text ?? ''}
          filename={content.title}
          initialScroll={initialScroll}
          onScroll={onScroll}
        />
      )}
      {branch === 'markdown' && (
        <MarkdownPreview
          scrollerRef={markdownRef}
          text={content.text ?? ''}
          resolveImage={(src) => src}
          initialScroll={initialScroll}
          onScroll={onScroll}
        />
      )}
    </section>
  );
}
