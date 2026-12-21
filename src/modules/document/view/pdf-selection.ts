import type { SelectionContext } from '@dela-agent/platform/protocol/selection';
import type { PageViewport } from 'pdfjs-dist';
import type { PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs';

import type { PdfHighlight } from '../contract';

type PdfSelectionRect = PdfHighlight['rects'][number];
export type PdfSelection = Pick<PdfHighlight, 'text' | 'rects'> & { context?: SelectionContext };
export type PdfMarkTone = PdfHighlight['tone'];
export type PdfMarkStyle = PdfHighlight['style'];

export function pdfRectToViewport(rect: PdfSelectionRect, viewport: PageViewport) {
  const [x1, y1] = viewport.convertToViewportPoint(rect.x1, rect.y1);
  const [x2, y2] = viewport.convertToViewportPoint(rect.x2, rect.y2);
  return {
    left: (Math.min(x1, x2) / viewport.width) * 100,
    top: (Math.min(y1, y2) / viewport.height) * 100,
    width: (Math.abs(x2 - x1) / viewport.width) * 100,
    height: (Math.abs(y2 - y1) / viewport.height) * 100,
  };
}

export function readPdfSelection(
  selection: Selection | null,
  viewer: PDFViewer,
): Omit<PdfSelection, 'context'> | null {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const root = viewer.viewer;
  if (!root) return null;
  for (const node of [selection.anchorNode, selection.focusNode]) {
    const element = node?.nodeType === Node.ELEMENT_NODE ? (node as Element) : node?.parentElement;
    if (!node || !root.contains(node) || !element?.closest('.textLayer')) return null;
  }
  const rects: PdfSelectionRect[] = [];
  for (const layer of root.querySelectorAll<HTMLElement>('.textLayer')) {
    const pageNumber = Number(layer.closest<HTMLElement>('[data-page-number]')?.dataset.pageNumber);
    const page = viewer.getPageView(pageNumber - 1);
    if (!page) continue;
    const bounds = page.div.getBoundingClientRect();
    if (!bounds.width || !bounds.height) continue;
    const viewport = page.viewport;
    for (let index = 0; index < selection.rangeCount; index++) {
      const range = selection.getRangeAt(index);
      if (!range.intersectsNode(layer)) continue;
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!range.intersectsNode(node)) continue;
        const part = document.createRange();
        part.selectNodeContents(node);
        if (range.startContainer === node) part.setStart(node, range.startOffset);
        if (range.endContainer === node) part.setEnd(node, range.endOffset);
        if (part.collapsed) continue;
        for (const rect of part.getClientRects()) {
          const left = Math.max(rect.left, bounds.left);
          const top = Math.max(rect.top, bounds.top);
          const right = Math.min(rect.right, bounds.right);
          const bottom = Math.min(rect.bottom, bounds.bottom);
          if (right <= left || bottom <= top) continue;
          const [x1, y1] = viewport.convertToPdfPoint(
            ((left - bounds.left) * viewport.width) / bounds.width,
            ((top - bounds.top) * viewport.height) / bounds.height,
          );
          const [x2, y2] = viewport.convertToPdfPoint(
            ((right - bounds.left) * viewport.width) / bounds.width,
            ((bottom - bounds.top) * viewport.height) / bounds.height,
          );
          rects.push({
            page: pageNumber,
            x1: Math.min(x1, x2),
            y1: Math.min(y1, y2),
            x2: Math.max(x1, x2),
            y2: Math.max(y1, y2),
          });
        }
      }
    }
  }
  return rects.length ? { text, rects } : null;
}
