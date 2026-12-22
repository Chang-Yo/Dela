import { useEffect, useRef, useState, type RefObject } from 'react';
import type { WorkspaceChat } from '@dela-agent/platform/protocol/agent';
import { Card } from '@kynthos/ui/Card';
import { cn } from '@dela-internal/components/lib/cn';

function excerpt(text: string) {
  const trimmed = text.trimStart();
  const start = trimmed.slice(0, 64).replace(/\s+/g, ' ');
  return trimmed.length > 64 ? start + '…' : start;
}

export function ChatHistory({
  messages,
  scrollRef,
  contentRef,
  onJump,
}: {
  messages: WorkspaceChat['messages'];
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  onJump: () => void;
}) {
  const turns = messages.flatMap((message, index) => {
    if (message.role !== 'user') return [];
    const title = excerpt(
      message.content ||
        message.attachments?.[0]?.name ||
        message.images?.[0]?.name ||
        message.comments?.[0]?.comment ||
        message.comments?.[0]?.quote ||
        message.materials?.[0]?.title ||
        '提问',
    );
    const next = messages[index + 1];
    const reply =
      next?.role === 'assistant' && !next.task && !next.extension && !next.compacted
        ? next.content
        : '';
    return [{ title, reply }];
  });
  const count = turns.length;
  const rail = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [preview, setPreview] = useState<number | null>(null);

  useEffect(() => {
    const viewport = scrollRef.current;
    const content = contentRef.current;
    const nav = rail.current;
    if (!viewport || !content || !nav) return;
    const anchors = Array.from(content.querySelectorAll<HTMLElement>('[data-chat-question]'));
    const update = () => {
      if (!nav.clientWidth) return;
      const maxScroll = viewport.scrollHeight - viewport.clientHeight;
      if (!maxScroll) {
        setCurrent(null);
        return;
      }
      const line = viewport.scrollTop + parseFloat(getComputedStyle(content).paddingTop) + 1;
      let position = 0;
      let end = anchors.length;
      while (position + 1 < end) {
        const middle = Math.floor((position + end) / 2);
        if (anchors[middle]!.offsetTop <= line) position = middle;
        else end = middle;
      }
      if (maxScroll - viewport.scrollTop <= 1) {
        // 末尾几轮可能同时可见，滚到底时保留用户点选的那一轮。
        const focused = Array.from(nav.children).findIndex(
          (tick) => tick === document.activeElement,
        );
        const question = anchors[focused];
        position = question && question.offsetTop >= viewport.scrollTop ? focused : count - 1;
      }
      setCurrent(position);
      if (nav.scrollHeight > nav.clientHeight && !nav.matches(':hover')) {
        nav.children[position]?.scrollIntoView({ block: 'nearest' });
      }
    };
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    observer.observe(content);
    viewport.addEventListener('scroll', update, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', update);
    };
  }, [count, scrollRef, contentRef]);

  if (count < 2) return null;
  const jump = (position: number, dragging = false) => {
    const anchor =
      contentRef.current?.querySelectorAll<HTMLElement>('[data-chat-question]')[position];
    if (!anchor) return;
    onJump();
    const viewport = scrollRef.current;
    if (viewport && viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 1) {
      setCurrent(position);
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const far = viewport && Math.abs(viewport.scrollTop - anchor.offsetTop) > viewport.clientHeight;
    anchor.scrollIntoView({
      block: 'start',
      behavior: reduced || dragging || far ? 'instant' : 'smooth',
    });
  };
  const selected = preview === null ? undefined : turns[preview];

  return (
    <nav
      aria-label="对话历史"
      className={cn(
        'pointer-events-none absolute inset-y-16 left-2 hidden w-8 flex-col justify-center @5xl:flex',
        current === null && 'invisible',
      )}
      style={{ anchorScope: '--chat-tick' }}
      onPointerLeave={() => setPreview(null)}
      onWheel={() => setPreview(null)}
      onBlur={() => setPreview(null)}
    >
      <div ref={rail} className="pointer-events-auto flex flex-col overflow-y-auto scrollbar-none">
        {turns.map(({ title }, position) => {
          const active = position === current;
          const distance = preview === null ? Infinity : Math.abs(position - preview);
          return (
            <button
              key={position}
              type="button"
              aria-label={`第 ${position + 1} 轮，${title}`}
              aria-current={active ? 'location' : undefined}
              className="flex h-3.5 min-h-2 items-center rounded-chip ps-1 focus-visible:-outline-offset-2"
              style={{ anchorName: distance === 0 ? '--chat-tick' : undefined }}
              tabIndex={position === (preview ?? current) ? 0 : -1}
              onPointerMove={(event) => {
                if (event.pointerType === 'touch' || position === preview) return;
                setPreview(position);
              }}
              onPointerUp={(event) => {
                if (
                  event.button !== 0 ||
                  document.activeElement === event.currentTarget ||
                  !rail.current?.contains(document.activeElement)
                )
                  return;
                event.currentTarget.focus({ preventScroll: true });
                jump(position, true);
              }}
              onFocus={() => setPreview(position)}
              onClick={() => {
                setPreview(null);
                jump(position);
              }}
              onKeyDown={(event) => {
                const targets: Record<string, number> = {
                  ArrowDown: position + 1,
                  ArrowUp: position - 1,
                  Home: 0,
                  End: count - 1,
                };
                if (event.key === 'Escape') setPreview(null);
                const target = targets[event.key];
                if (target === undefined) return;
                event.preventDefault();
                rail.current?.querySelectorAll('button')[target]?.focus();
              }}
            >
              <span
                className={cn(
                  'h-0.5 w-6 origin-left scale-x-35 rounded-full bg-ink-3/45 transition duration-fast ease-out motion-reduce:transition-none',
                  distance === 2 && 'scale-x-50',
                  distance === 1 && 'scale-x-65',
                  active && 'scale-x-75 bg-ink-2',
                  distance === 0 && 'scale-x-100 bg-ink',
                )}
              />
            </button>
          );
        })}
      </div>
      {selected && (
        <Card
          variant="surface"
          aria-hidden
          style={{ positionAnchor: '--chat-tick', top: 'anchor(center)' }}
          className="absolute left-full z-20 ml-2 grid w-72 -translate-y-1/2 gap-1.5 border-0 p-3 text-sm text-ink shadow-raised wrap-anywhere"
        >
          <p className="line-clamp-2 font-medium">{selected.title}</p>
          {selected.reply && (
            <p className="line-clamp-2 text-xs text-ink-2">{excerpt(selected.reply)}</p>
          )}
        </Card>
      )}
    </nav>
  );
}
