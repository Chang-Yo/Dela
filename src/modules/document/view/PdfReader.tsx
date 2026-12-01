import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import {
  AnnotationMode,
  getDocument,
  GlobalWorkerOptions,
  PDFDataRangeTransport,
  type PDFDocumentLoadingTask,
} from 'pdfjs-dist';
import { EventBus, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, Minus, MoveHorizontal, Plus } from 'lucide-react';
import { DocumentToolbar } from '../../../ui/document-toolbar';
import { Button } from '../../../ui/button';
import { Input } from '../../../ui/input';
import { DropdownMenuItem, DropdownMenuLabel } from '../../../ui/dropdown-menu';
import 'pdfjs-dist/web/pdf_viewer.css';
import { ErrorText } from '../../../ui/error-text';
import { errorMessage } from '../../../core/protocol/contract';
import { InlineButton } from '../../../ui/inline-button';

declare const __PDF_ASSET_DIR__: string;
GlobalWorkerOptions.workerSrc = workerUrl;
// Bound each page bitmap to 16 MiB; the official viewer owns its LRU and render queue.
const MAX_PIXELS = 4 * 1024 * 1024;
const DRAWING_DELAY = 400;

export function PdfReader({
  url,
  initialScroll,
  onScroll,
  toolbar,
}: {
  url: string;
  initialScroll: () => number;
  onScroll?: (top: number) => void;
  toolbar?: (items: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const pages = useRef<HTMLDivElement>(null);
  const viewer = useRef<PDFViewer | null>(null);
  const position = useRef(initialScroll());
  const reportScroll = useEffectEvent((top: number) => onScroll?.(top));
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [current, setCurrent] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    let disposed = false;
    let initialized = false;
    const element = host.current!;
    const controller = new AbortController();
    const lifecycle = new AbortController();
    const eventBus = new EventBus();
    const options = {
      container: element,
      viewer: pages.current!,
      eventBus,
      removePageBorders: true,
      annotationMode: AnnotationMode.DISABLE,
      enableAutoLinking: false,
      maxCanvasPixels: MAX_PIXELS,
      enableDetailCanvas: false,
      abortSignal: lifecycle.signal,
    };
    const instance = new PDFViewer(options);
    viewer.current = instance;
    let task: PDFDocumentLoadingTask | undefined;
    const fail = (error: unknown) => {
      if (disposed || controller.signal.aborted) return;
      setError(errorMessage(error));
      initialized = false;
      setPageCount(0);
      controller.abort();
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
      instance.update();
    });
    eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => {
      setCurrent(pageNumber);
      setPageInput(String(pageNumber));
    });
    eventBus.on('scalechanging', ({ scale }: { scale: number }) => setZoom(scale));
    eventBus.on('updateviewarea', savePosition);
    eventBus.on('pagerendered', ({ error }: { error?: unknown }) => {
      if (error) fail(error);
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
    // PDF.js only enables automatic range loading for http(s). Our scoped local
    // protocol therefore supplies its explicit range transport through fetch.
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
      instance.setDocument(doc);
    })().catch(fail);
    return () => {
      disposed = true;
      resize.disconnect();
      lifecycle.abort();
      controller.abort();
      instance.setDocument(null!);
      viewer.current = null;
      void task?.destroy();
    };
  }, [url, attempt]);
  const go = (page: number) => {
    if (viewer.current && Number.isFinite(page) && pageCount)
      viewer.current.currentPageNumber = Math.min(pageCount, Math.max(1, Math.trunc(page)));
  };
  const items = (
    <>
      <form
        className="flex items-center gap-2 px-2 py-1 text-xs"
        onKeyDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          go(Number(pageInput));
        }}
      >
        <label>
          跳转到{' '}
          <Input
            aria-label="PDF 页码"
            className="w-16"
            value={pageInput}
            onChange={(event) => setPageInput(event.target.value)}
          />
        </label>
      </form>
      <DropdownMenuLabel>
        第 {current} / {pageCount || '…'} 页 · {Math.round(zoom * 100)}%
      </DropdownMenuLabel>
      <DropdownMenuItem disabled={!pageCount || current === 1} onSelect={() => go(current - 1)}>
        <ChevronLeft />
        上一页
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!pageCount || current === pageCount}
        onSelect={() => go(current + 1)}
      >
        <ChevronRight />
        下一页
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!pageCount}
        onSelect={() => {
          if (viewer.current) viewer.current.currentScaleValue = '1';
        }}
      >
        重置缩放到 100%
      </DropdownMenuItem>
    </>
  );
  const actions = (
    <>
      <Button
        size="icon-sm"
        variant="ghost"
        className="rounded-full"
        aria-label="缩小 PDF"
        title="缩小 PDF"
        disabled={!pageCount}
        onClick={() => viewer.current?.decreaseScale({ drawingDelay: DRAWING_DELAY })}
      >
        <Minus />
      </Button>
      <span className="min-w-10 text-center text-xs tabular-nums text-ink-2">
        {Math.round(zoom * 100)}%
      </span>
      <Button
        size="icon-sm"
        variant="ghost"
        className="rounded-full"
        aria-label="放大 PDF"
        title="放大 PDF"
        disabled={!pageCount}
        onClick={() => viewer.current?.increaseScale({ drawingDelay: DRAWING_DELAY })}
      >
        <Plus />
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        className="rounded-full"
        aria-label="适合宽度"
        title="适合宽度"
        disabled={!pageCount}
        onClick={() => {
          if (viewer.current) viewer.current.currentScaleValue = 'page-width';
        }}
      >
        <MoveHorizontal />
      </Button>
    </>
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {toolbar ? (
        toolbar(items, actions)
      ) : (
        <DocumentToolbar
          path={['PDF']}
          align="center"
          actions={actions}
          onReload={() => setAttempt((value) => value + 1)}
        >
          {items}
        </DocumentToolbar>
      )}
      <div className="relative min-h-0 flex-1">
        <div
          ref={host}
          className="absolute inset-0 overflow-auto overscroll-contain bg-inset [overflow-anchor:none] [scrollbar-gutter:stable]"
        >
          <div ref={pages} className="pdfViewer dela-pdf-pages" />
        </div>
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
