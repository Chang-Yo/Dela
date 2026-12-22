import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { CommentFloat } from './comment-float';

const EDGE_REM = 0.5;
const HIGHLIGHT = 'dela-reply-comment';

interface FloatingAnchor {
  top: number;
  bottom: number;
  topCenter: number;
  bottomCenter: number;
}

interface FloatingSpot {
  top: number;
  left: number;
  side: 'top' | 'bottom';
}

interface SelectionTarget {
  range: Range;
  quote: string;
}

function placeFloating(
  anchor: FloatingAnchor,
  box: { width: number; height: number },
  view: { width: number; height: number },
  edge: number,
  pin: boolean,
): FloatingSpot | null {
  if (!pin && (anchor.bottom <= 0 || anchor.top >= view.height)) return null;
  const maxTop = Math.max(edge, view.height - edge - box.height);
  const above = anchor.top - edge - box.height;
  const below = anchor.bottom + edge;
  const side = above >= edge || below > maxTop ? 'top' : 'bottom';
  const top = Math.min(Math.max(side === 'top' ? above : below, edge), maxTop);
  const center = side === 'top' ? anchor.topCenter : anchor.bottomCenter;
  const left = Math.min(
    Math.max(center - box.width / 2, edge),
    Math.max(edge, view.width - edge - box.width),
  );
  return { top, left, side };
}

function SelectionFloat({
  rootRef,
  accept,
  children,
}: {
  rootRef: RefObject<HTMLElement | null>;
  accept: (selection: Selection | null, root: HTMLElement) => SelectionTarget | null;
  children: (
    target: SelectionTarget,
    controls: { editing: boolean; setEditing: (editing: boolean) => void; close: () => void },
  ) => ReactNode;
}) {
  const [target, setTarget] = useState<SelectionTarget | null>(null);
  const [editing, setEditing] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scroller = rootRef.current;
    if (!scroller) return;
    let frame = 0;
    const inBox = (event: Event) =>
      boxRef.current?.contains(event.target as Node) ||
      (event.target instanceof Element && event.target.closest('[data-selection-menu]'));
    const down = (event: PointerEvent) => {
      if (!inBox(event) && event.target !== scroller) {
        setEditing(false);
        setTarget(null);
      }
    };
    const scheduleSelection = (event: Event) => {
      if (
        event instanceof KeyboardEvent &&
        !(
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
        )
      )
        return;
      if (inBox(event)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = accept(window.getSelection(), scroller);
        if (next) {
          setEditing(false);
          setTarget(next);
        }
      });
    };
    const collapse = () => {
      if (window.getSelection()?.isCollapsed && !editing) setTarget(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !editing) setTarget(null);
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('pointerup', scheduleSelection);
    document.addEventListener('keydown', scheduleSelection);
    document.addEventListener('selectionchange', collapse);
    document.addEventListener('keydown', escape);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointerup', scheduleSelection);
      document.removeEventListener('keydown', scheduleSelection);
      document.removeEventListener('selectionchange', collapse);
      document.removeEventListener('keydown', escape);
    };
  }, [rootRef, accept, editing]);

  useLayoutEffect(() => {
    const scroller = rootRef.current;
    const box = boxRef.current;
    if (!target || !scroller || !box) return;
    const place = () => {
      const rects = [...target.range.getClientRects()].filter((rect) => rect.width || rect.height);
      if (!rects.length) {
        setTarget(null);
        return;
      }
      const view = scroller.getBoundingClientRect();
      const first = rects[0]!;
      const last = rects.at(-1)!;
      const body = box.querySelector<HTMLElement>('[data-float-body]') ?? box;
      const spot = placeFloating(
        {
          top: Math.min(...rects.map((rect) => rect.top)) - view.top,
          bottom: Math.max(...rects.map((rect) => rect.bottom)) - view.top,
          topCenter: (first.left + first.right) / 2 - view.left,
          bottomCenter: (last.left + last.right) / 2 - view.left,
        },
        {
          width: Math.max(body.offsetWidth, body.scrollWidth),
          height: Math.max(body.offsetHeight, body.scrollHeight),
        },
        { width: scroller.clientWidth, height: scroller.clientHeight },
        EDGE_REM * parseFloat(getComputedStyle(document.documentElement).fontSize),
        editing,
      );
      box.style.visibility = spot ? '' : 'hidden';
      if (!spot) return;
      box.style.top = `${spot.top}px`;
      box.style.left = `${spot.left}px`;
      box.style.transformOrigin = spot.side === 'top' ? 'bottom center' : 'top center';
    };
    place();
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    scroller.addEventListener('scroll', schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(scroller);
    observer.observe(box);
    const contentObserver = new MutationObserver(schedule);
    contentObserver.observe(box, { childList: true, subtree: true });
    for (const child of scroller.children) observer.observe(child);
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', schedule);
      observer.disconnect();
      contentObserver.disconnect();
    };
  }, [rootRef, target, editing]);

  useEffect(() => {
    if (!target || !editing || !CSS.highlights) return;
    CSS.highlights.set(HIGHLIGHT, new Highlight(target.range));
    return () => {
      CSS.highlights.delete(HIGHLIGHT);
    };
  }, [target, editing]);

  if (!target) return null;
  return (
    <CommentFloat
      editing={editing}
      key={editing ? 'input' : 'tip'}
      ref={boxRef}
      data-slot="selection-float"
    >
      {children(target, {
        editing,
        setEditing,
        close: () => {
          setEditing(false);
          setTarget(null);
        },
      })}
    </CommentFloat>
  );
}

export { SelectionFloat, type SelectionTarget };
