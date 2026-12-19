import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { DocumentFind } from './DocumentFind';
import { MarkdownOutline } from './DocumentOutline';
import { useQuery } from '@tanstack/react-query';
import { Copy } from 'lucide-react';

import { Button } from '../../../ui/button';
import { Card } from '../../../ui/card';
import { HtmlFrame } from '../../../ui/html-frame';
import { showToast } from '../../../ui/toast';
import { TextEditor } from './TextEditor';
import { TextDocument } from './TextDocument';
import { useDocumentDrafts } from './drafts';
import { workspaceClient } from '../../workspace/view';
import { useContentLoader, type LoadedDocument } from './loader';
import { documentScrollOf, documentViewKey, rememberDocumentView } from './view-memory';
import { parseDocumentTabId } from './tab-id';
import { Spinner } from '../../../ui/spinner';
import { errorMessage } from '../../../core/protocol/contract';
import type { TabId } from '../../../core/protocol/workbench';
import { DocumentToolbar, type DocumentToolbarSlots } from './DocumentToolbar';
import { parseRemoteNodeId } from '../../workspace/contract';
import { MarkdownPreview } from './MarkdownPreview';
import { TEXT_EDIT_MAX_BYTES } from '../../../core/protocol/files';

const EDIT_LIMIT_MB = Math.round(TEXT_EDIT_MAX_BYTES / 1024 / 1024);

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
    queryFn: async () => {
      const drafts = useDocumentDrafts.getState();
      const cached = entryId ? drafts.drafts[entryId] : undefined;
      if (!entryId || !cached) return loader.loadDocument(tabId);
      await drafts.load(entryId, 'refresh');
      return { content: (useDocumentDrafts.getState().drafts[entryId] ?? cached).content };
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

  const large = content.large === true;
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
      {content.truncated && branch === 'text' && (
        <p className="shrink-0 border-b px-4 py-2 text-xs text-ink-3">
          文件超过 {EDIT_LIMIT_MB} MB，这里只显示开头部分，已关闭语法高亮。
        </p>
      )}
      {branch === 'text' && (
        <TextEditor
          onView={setEditor}
          readOnly
          large={large}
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
      {branch === 'markdown' &&
        (large ? (
          <TextEditor
            onView={setEditor}
            readOnly
            large
            ariaLabel="文件只读预览"
            onChange={() => {}}
            onSave={() => {}}
            saveOnBlur={false}
            value={content.text ?? ''}
            filename={content.title}
            initialScroll={initialScroll}
            onScroll={onScroll}
          />
        ) : (
          <MarkdownPreview
            scrollerRef={markdownRef}
            text={content.text ?? ''}
            resolveImage={(src) => src}
            initialScroll={initialScroll}
            onScroll={onScroll}
          />
        ))}
    </section>
  );
}
