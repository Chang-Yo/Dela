import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import {
  AnnotationMode,
  getDocument,
  GlobalWorkerOptions,
  PDFDataRangeTransport,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
} from 'pdfjs-dist';
import {
  EventBus,
  FindState,
  LinkTarget,
  PDFFindController,
  PDFLinkService,
  PDFViewer,
} from 'pdfjs-dist/web/pdf_viewer.mjs';
import type { SearchQuery } from '@codemirror/search';
import { DocumentFind, type FindCount } from './DocumentFind';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { BookMarked, Minus, MoveHorizontal, Plus, X } from 'lucide-react';
import { DocumentToolbar, type DocumentToolbarSlots } from './DocumentToolbar';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { Input } from '../../../ui/input';
import 'pdfjs-dist/web/pdf_viewer.css';
import { ErrorText } from '../../../ui/error-text';
import { createClient, errorMessage } from '../../../core/protocol/contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { documentContract } from '../contract';
import { selectionContext } from '../../chat/contract';
import { PdfSelectionActions } from './PdfSelectionActions';
import { DocumentOutline, type OutlineItem } from './DocumentOutline';
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/popover';
import { showToast } from '../../../ui/toast';
import { InlineButton } from '../../../ui/inline-button';
import { pdfRectToViewport, readPdfSelection, type PdfSelection } from './pdf-selection';

const documentClient = createClient(documentContract, window.dela?.bridge);

declare const __PDF_ASSET_DIR__: string;
GlobalWorkerOptions.workerSrc = workerUrl;
// PDF.js owns rendering and eviction; cap each page bitmap at 16 MiB.
const MAX_PIXELS = 4 * 1024 * 1024;
const DRAWING_DELAY = 400;
const annotationIcons = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../../../../node_modules/pdfjs-dist/web/images/annotation-*.svg', {
      eager: true,
      query: '?url',
      import: 'default',
    }),
  ).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1), url]),
);

export class PdfFind extends PDFFindController {
  hasText = false;

  override match(query: string | string[], content: string, page: number) {
    if (content.trim()) this.hasText = true;
    return super.match(query, content, page);
  }

  start(query: SearchQuery, report: (result: FindCount) => void) {
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const bus = this._eventBus;
    const params = {
      source: this,
      query: query.search,
      caseSensitive: query.caseSensitive,
      entireWord: query.wholeWord,
      highlightAll: true,
    };
    bus.on(
      'updatefindmatchescount',
      ({ matchesCount }: { matchesCount: FindCount }) => {
        if (matchesCount.total) report(matchesCount);
      },
      options,
    );
    bus.on(
      'updatefindcontrolstate',
      ({
        state,
        matchesCount,
        rawQuery,
      }: {
        state: number;
        matchesCount: FindCount;
        rawQuery: string;
      }) => {
        if (rawQuery !== query.search || state === FindState.PENDING) return;
        if (state === FindState.NOT_FOUND) report({ ...matchesCount, noText: !this.hasText });
        else if (matchesCount.total) report(matchesCount);
      },
      options,
    );
    bus.dispatch('find', { ...params, type: '', findPrevious: false });
    return {
      step: (previous: boolean) =>
        bus.dispatch('find', { ...params, type: 'again', findPrevious: previous }),
      close: () => {
        listeners.abort();
        bus.dispatch('findbarclose', { source: this });
      },
    };
  }
}

class SafePdfLinkService extends PDFLinkService {
  override addLinkAttributes(link: HTMLAnchorElement, url: string, newWindow?: boolean) {
    const parsed = URL.parse(url);
    if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
      link.removeAttribute('href');
      link.onclick = () => false;
      return;
    }
    super.addLinkAttributes(link, parsed.href, newWindow);
  }
}

async function pageText(doc: PDFDocumentProxy, pageNumber: number) {
  const page = await doc.getPage(pageNumber);
  const content = await page.getTextContent();
  return content.items
    .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : ''))
    .join('')
    .trim();
}

interface PdfReaderProps {
  groupId: string;
  url: string;
  initialScroll: () => number;
  onScroll?: (top: number) => void;
  toolbar?: (slots: DocumentToolbarSlots) => ReactNode;
  title?: string;
  entryId?: string;
}

export function PdfReader({
  groupId,
  url,
  initialScroll,
  onScroll,
  toolbar,
  title = 'PDF',
  entryId,
}: PdfReaderProps) {
  const queryClient = useQueryClient();
  const [selection, setSelection] = useState<PdfSelection | null>(null);
  const links = useRef<SafePdfLinkService | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const pages = useRef<HTMLDivElement>(null);
  const viewer = useRef<PDFViewer | null>(null);
  const find = useRef<PdfFind | null>(null);
  const position = useRef(initialScroll());
  const reportScroll = useEffectEvent((top: number) => onScroll?.(top));
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [documentId, setDocumentId] = useState('');
  const highlightsQuery = useQuery({
    queryKey: ['pdf-highlights', documentId],
    queryFn: () => documentClient.highlights(documentId),
    enabled: Boolean(documentId),
  });
  const highlights = highlightsQuery.data ?? [];
  const saveHighlight = useMutation({
    mutationFn: documentClient.addHighlight,
    onSuccess: (marks) => queryClient.setQueryData(['pdf-highlights', documentId], marks),
    onError: (error) =>
      showToast({ variant: 'error', title: '保存高亮失败', description: errorMessage(error) }),
  });
  const removeHighlight = useMutation({
    mutationFn: documentClient.removeHighlight,
    onSuccess: (marks) => queryClient.setQueryData(['pdf-highlights', documentId], marks),
    onError: (error) =>
      showToast({ variant: 'error', title: '删除高亮失败', description: errorMessage(error) }),
  });
  const captureSelection = useEffectEvent(async (instance: PDFViewer, signal: AbortSignal) => {
    const doc = instance.pdfDocument;
    if (!doc) return;
    const native = window.getSelection();
    const next = readPdfSelection(native, instance);
    setSelection(null);
    if (!next || !native) {
      return;
    }
    const range = native.getRangeAt(0);
    const first = Math.min(...next.rects.map((rect) => rect.page));
    const last = Math.max(...next.rects.map((rect) => rect.page));
    try {
      const prefix = range.cloneRange();
      prefix.selectNodeContents(instance.getPageView(first - 1).div.querySelector('.textLayer')!);
      prefix.setEnd(range.startContainer, range.startOffset);
      const suffix = range.cloneRange();
      suffix.selectNodeContents(instance.getPageView(last - 1).div.querySelector('.textLayer')!);
      suffix.setStart(range.endContainer, range.endOffset);
      let before = prefix.toString();
      let after = suffix.toString();
      for (let page = first - 1; page > 0 && before.length < 1000; page--) {
        if (signal.aborted) return;
        before = (await pageText(doc, page)) + '\n' + before;
      }
      for (let page = last + 1; page <= doc.numPages && after.length < 1000; page++) {
        if (signal.aborted) return;
        after += '\n' + (await pageText(doc, page));
      }
      if (!signal.aborted)
        setSelection({ ...next, context: selectionContext(before, next.text, after) });
    } catch (error) {
      if (!signal.aborted) {
        console.warn('Unable to read PDF selection', error);
        setSelection(null);
      }
    }
  });
  const renderHighlights = useEffectEvent((instance: PDFViewer) => {
    const root = instance.viewer;
    if (!root) return;
    for (const layer of root.querySelectorAll('[data-pdf-highlights]')) layer.remove();
    const layers = new Map<number, HTMLDivElement>();
    for (const highlight of highlights) {
      for (const rect of highlight.rects) {
        const page = instance.getPageView(rect.page - 1);
        if (!page) continue;
        let layer = layers.get(rect.page);
        if (!layer) {
          layer = document.createElement('div');
          layer.dataset.pdfHighlights = '';
          layer.setAttribute('aria-hidden', 'true');
          layer.className = 'pointer-events-none absolute inset-0 z-10 select-none';
          page.div.append(layer);
          layers.set(rect.page, layer);
        }
        const bounds = pdfRectToViewport(rect, page.viewport);
        const mark = document.createElement('div');
        mark.dataset.pdfHighlight = highlight.id;
        mark.dataset.markStyle = highlight.style;
        mark.className = 'absolute';
        mark.style.setProperty('--mark-color', `var(--mark-${highlight.tone})`);
        Object.assign(mark.style, {
          left: `${bounds.left}%`,
          top: `${bounds.top}%`,
          width: `${bounds.width}%`,
          height: `${bounds.height}%`,
        });
        layer.append(mark);
      }
    }
  });
  useEffect(() => {
    if (viewer.current) renderHighlights(viewer.current);
  }, [highlights]);
  useEffect(() => {
    let disposed = false;
    let initialized = false;
    const element = host.current!;
    const controller = new AbortController();
    const lifecycle = new AbortController();
    const eventBus = new EventBus();
    const linkService = new SafePdfLinkService({
      eventBus,
      externalLinkTarget: LinkTarget.BLANK,
      externalLinkRel: 'noopener noreferrer',
    });
    links.current = linkService;
    find.current = new PdfFind({ eventBus, linkService });
    const options = {
      container: element,
      viewer: pages.current!,
      eventBus,
      linkService,
      findController: find.current,
      removePageBorders: true,
      annotationMode: AnnotationMode.ENABLE,
      enableAutoLinking: false,
      maxCanvasPixels: MAX_PIXELS,
      enableDetailCanvas: false,
      abortSignal: lifecycle.signal,
    };
    const instance = new PDFViewer(options);
    viewer.current = instance;
    linkService.setViewer(instance);
    let selectionRequest: AbortController | undefined;
    let selectionFrame = 0;
    const selectionChanged = () => {
      cancelAnimationFrame(selectionFrame);
      selectionRequest?.abort();
      selectionRequest = new AbortController();
      void captureSelection(instance, selectionRequest.signal);
    };
    const selectionKeyDown = (event: KeyboardEvent) => {
      if (!(
        (event.shiftKey &&
          [
            'ArrowLeft',
            'ArrowRight',
            'ArrowUp',
            'ArrowDown',
            'Home',
            'End',
            'PageUp',
            'PageDown',
          ].includes(event.key)) ||
        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a')
      ))
        return;
      cancelAnimationFrame(selectionFrame);
      selectionFrame = requestAnimationFrame(selectionChanged);
    };
    element.addEventListener('mouseup', selectionChanged, { signal: lifecycle.signal });
    document.addEventListener('keydown', selectionKeyDown, { signal: lifecycle.signal });
    let task: PDFDocumentLoadingTask | undefined;
    const fail = (error: unknown) => {
      if (disposed || controller.signal.aborted) return;
      setError(errorMessage(error));
      initialized = false;
      setPageCount(0);
      setDocumentId('');
      selectionRequest?.abort();
      setSelection(null);
      controller.abort();
      linkService.setDocument(null);
      instance.setDocument(null!);
      void task?.destroy();
    };
    const savePosition = () => {
      if (!initialized || disposed) return;
      const index = instance.currentPageNumber - 1;
      const page = instance.getPageView(index).div;
      if (!page.clientHeight) return;
      position.current = Math.max(
        0,
        index +
          Math.max(0, Math.min(0.999, (element.scrollTop - page.offsetTop) / page.clientHeight)),
      );
      reportScroll(position.current);
    };
    eventBus.on('pagesinit', () => {
      if (disposed) return;
      instance.currentScaleValue = '1';
      const index = Math.min(instance.pagesCount - 1, Math.floor(position.current));
      instance.currentPageNumber = index + 1;
      const page = instance.getPageView(index).div;
      element.scrollTop = page.offsetTop + (position.current % 1) * page.clientHeight;
      initialized = true;
      setPageCount(instance.pagesCount);
      renderHighlights(instance);
      instance.update();
    });
    eventBus.on('scalechanging', ({ scale }: { scale: number }) => {
      setZoom(scale);
      renderHighlights(instance);
    });
    eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) =>
      setCurrentPage(pageNumber),
    );
    eventBus.on('rotationchanging', () => renderHighlights(instance));
    eventBus.on('textlayerrendered', () => renderHighlights(instance));
    eventBus.on(
      'annotationlayerrendered',
      ({ source }: { source: { annotationLayer?: { div: HTMLDivElement | null } } }) => {
        for (const image of source.annotationLayer?.div?.querySelectorAll<HTMLImageElement>(
          'img',
        ) ?? []) {
          const name = image.getAttribute('src')?.split('/').pop();
          if (name && annotationIcons[name]) image.src = annotationIcons[name];
        }
      },
    );
    eventBus.on('updateviewarea', savePosition);
    eventBus.on('pagerendered', ({ error }: { error?: unknown }) => {
      if (error) fail(error);
      else renderHighlights(instance);
    });
    const resize = new ResizeObserver(() => {
      if (!initialized) return;
      if (instance.currentScaleValue === 'page-width') instance.currentScaleValue = 'page-width';
      instance.update();
    });
    resize.observe(element);
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey || !initialized) return;
      event.preventDefault();
      instance.update();
      const bounds = element.getBoundingClientRect();
      instance.updateScale({
        ...(event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
          ? { scaleFactor: Math.exp(-event.deltaY / 100) }
          : { steps: -Math.sign(event.deltaY) }),
        drawingDelay: DRAWING_DELAY,
        origin: [
          event.clientX - bounds.left + element.offsetLeft,
          event.clientY - bounds.top + element.offsetTop,
        ],
      });
    };
    element.addEventListener('wheel', wheel, { passive: false, signal: lifecycle.signal });
    const assetBase = new URL(
      import.meta.env.DEV ? '/@fs/' + __PDF_ASSET_DIR__ + '/' : './pdfjs/',
      document.baseURI,
    ).href;
    // Our scoped local protocol needs explicit range transport, unlike HTTP(S).
    void (async () => {
      const initial = await fetch(url, {
        headers: { Range: 'bytes=0-65535' },
        signal: controller.signal,
      });
      const length = Number(initial.headers.get('content-range')?.split('/')[1]);
      if (initial.status !== 206 || !Number.isSafeInteger(length) || length <= 0)
        throw new Error('无法分段读取 PDF');
      const bytes = new Uint8Array(await initial.arrayBuffer());
      if (disposed) return;
      const range = new PDFDataRangeTransport(length, bytes, true);
      range.requestDataRange = (begin, end) => {
        void fetch(url, {
          headers: { Range: `bytes=${begin}-${end - 1}` },
          signal: controller.signal,
        })
          .then(async (response) => {
            if (response.status !== 206) throw new Error('PDF 分段读取失败');
            const data = new Uint8Array(await response.arrayBuffer());
            if (data.length !== end - begin) throw new Error('PDF 分段数据不完整');
            if (!disposed) range.onDataRange(begin, data);
          })
          .catch(fail);
      };
      range.abort = () => controller.abort();
      task = getDocument({
        range,
        cMapUrl: assetBase + 'cmaps/',
        cMapPacked: true,
        standardFontDataUrl: assetBase + 'standard_fonts/',
        wasmUrl: assetBase + 'wasm/',
        disableAutoFetch: true,
        disableStream: true,
        canvasMaxAreaInBytes: MAX_PIXELS * 4,
      });
      const doc = await task.promise;
      if (disposed) return;
      linkService.setDocument(doc);
      instance.setDocument(doc);
      setDocumentId(doc.fingerprints[0] ?? '');
    })().catch(fail);
    return () => {
      disposed = true;
      resize.disconnect();
      lifecycle.abort();
      controller.abort();
      cancelAnimationFrame(selectionFrame);
      selectionRequest?.abort();
      linkService.setDocument(null);
      instance.setDocument(null!);
      setDocumentId('');
      viewer.current = null;
      find.current = null;
      links.current = null;
      void task?.destroy();
    };
  }, [url, attempt]);
  const outline = (
    <DocumentOutline
      read={async () => {
        if (!viewer.current?.pdfDocument) return [];
        const items = await viewer.current.pdfDocument.getOutline();
        const flattened: OutlineItem[] = [];
        const visit = (entries: NonNullable<typeof items>, depth: number) => {
          for (const item of entries) {
            flattened.push({
              title: item.title,
              level: depth,
              select: () => {
                if (item.dest) void links.current?.goToDestination(item.dest);
              },
            });
            visit(item.items, depth + 1);
          }
        };
        visit(items ?? [], 0);
        return flattened;
      }}
    />
  );
  const highlightList = (
    <Popover>
      <Tooltip content="高亮清单">
        <PopoverTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label="高亮清单">
            <BookMarked />
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="w-72 p-1">
        <div className="max-h-80 overflow-y-auto" data-slot="highlight-list-content">
          {highlightsQuery.error && (
            <p role="alert" className="p-2 text-xs text-danger-ink">
              {errorMessage(highlightsQuery.error)}
            </p>
          )}
          {highlightsQuery.isPending && (
            <p role="status" className="p-2 text-xs text-ink-3">
              正在读取高亮…
            </p>
          )}
          {!highlightsQuery.isPending && !highlightsQuery.error && !highlights.length && (
            <p className="p-2 text-xs text-ink-3">暂无高亮</p>
          )}
          {highlights.map((mark) => {
            const pages = [...new Set(mark.rects.map((rect) => rect.page))].join('、');
            const excerpt = mark.text.trim();
            return (
              <div key={mark.id} className="flex items-start gap-1 rounded-control hover:bg-hover">
                <Button
                  className="h-auto min-w-0 flex-1 flex-col items-start gap-0.5 py-1.5 text-left whitespace-normal"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const rect = mark.rects[0];
                    if (rect && viewer.current)
                      viewer.current.scrollPageIntoView({
                        pageNumber: rect.page,
                        destArray: [null, { name: 'XYZ' }, rect.x1, rect.y2, null],
                      });
                  }}
                >
                  <span className="flex w-full min-w-0 items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: `var(--mark-${mark.tone})` }}
                    />
                    <span className="min-w-0 flex-1 truncate text-xs text-ink">
                      {excerpt || `第 ${pages} 页`}
                    </span>
                  </span>
                  <span className="pl-3.5 text-xs text-ink-3">第 {pages} 页</span>
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="删除高亮"
                  className="mt-0.5"
                  disabled={removeHighlight.isPending}
                  onClick={() => removeHighlight.mutate({ documentId, id: mark.id })}
                >
                  <X />
                </Button>
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
  const actions = (
    <>
      <Tooltip content="缩小 PDF">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="缩小 PDF"
          disabled={!pageCount}
          onClick={() => viewer.current?.decreaseScale({ drawingDelay: DRAWING_DELAY })}
        >
          <Minus />
        </Button>
      </Tooltip>
      <span className="min-w-10 text-center text-xs tabular-nums text-ink-2">
        {Math.round(zoom * 100)}%
      </span>
      <Tooltip content="放大 PDF">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="放大 PDF"
          disabled={!pageCount}
          onClick={() => viewer.current?.increaseScale({ drawingDelay: DRAWING_DELAY })}
        >
          <Plus />
        </Button>
      </Tooltip>
      <Tooltip content="适合宽度">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="适合宽度"
          disabled={!pageCount}
          onClick={() => {
            if (viewer.current) viewer.current.currentScaleValue = 'page-width';
          }}
        >
          <MoveHorizontal />
        </Button>
      </Tooltip>
      <div className="ml-1.5 flex items-center gap-1 border-l pl-2 pr-1.5 text-xs tabular-nums text-ink-2 @max-lg:hidden">
        <Input
          key={currentPage}
          aria-label="PDF 页码"
          variant="ghost"
          className="h-7 w-10 rounded-control px-1.5 text-center text-xs hover:bg-hover focus-visible:bg-hover focus-visible:shadow-focus"
          inputMode="numeric"
          defaultValue={currentPage}
          disabled={!pageCount}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
          onBlur={(event) => {
            const page = Number(event.currentTarget.value);
            if (viewer.current && Number.isInteger(page) && page >= 1 && page <= pageCount)
              viewer.current.currentPageNumber = page;
            else event.currentTarget.value = String(currentPage);
          }}
        />
        <span className="text-ink-3">/ {pageCount}</span>
      </div>
    </>
  );
  const findTool = pageCount > 0 && <DocumentFind groupId={groupId} root={host} pdf={find} />;
  return (
    <div className="@container relative flex min-h-0 min-w-0 flex-1 flex-col">
      {toolbar ? (
        toolbar({ items: outline, actions, tools: highlightList, find: findTool })
      ) : (
        <DocumentToolbar
          items={outline}
          actions={actions}
          tools={highlightList}
          find={findTool}
          onReload={() => setAttempt((value) => value + 1)}
        />
      )}
      <div className="relative min-h-0 flex-1">
        <div
          ref={host}
          tabIndex={-1}
          className="absolute inset-0 overflow-auto overscroll-contain bg-inset [overflow-anchor:none] [scrollbar-gutter:stable]"
        >
          <div ref={pages} className="pdfViewer" />
        </div>
        <PdfSelectionActions
          rootRef={host}
          selection={selection}
          title={title}
          entryId={entryId}
          disabled={
            !documentId ||
            saveHighlight.isPending ||
            highlightsQuery.isPending ||
            highlightsQuery.isError
          }
          onHighlight={async (selected, tone, style) => {
            await saveHighlight.mutateAsync({
              documentId,
              highlight: {
                id: crypto.randomUUID(),
                text: selected.text,
                rects: selected.rects,
                tone,
                style,
              },
            });
          }}
        />
        {error && (
          <ErrorText size="sm" className="absolute inset-x-0 top-0 bg-surface p-3">
            PDF 打开失败：{error}
            <InlineButton
              className="ml-2"
              onClick={() => {
                setPageCount(0);
                setError('');
                setAttempt((value) => value + 1);
              }}
            >
              重试
            </InlineButton>
          </ErrorText>
        )}
        {!pageCount && !error && (
          <p role="status" className="absolute inset-x-0 top-0 p-3 text-sm text-ink-3">
            正在加载 PDF…
          </p>
        )}
      </div>
    </div>
  );
}
