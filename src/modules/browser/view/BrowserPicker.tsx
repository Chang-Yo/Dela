import { useEffect, useEffectEvent, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { useThrottledCallback } from 'use-debounce';
import { ChevronDown, ChevronLeft } from 'lucide-react';
import { CommentFloat, CommentFloatAction } from '../../../ui/agent/comment-float';
import type { ChatComment } from '../../../core/protocol/agent';
import { CommentInput } from '../../../ui/agent/comment-input';
import { QuoteBlock } from '../../../ui/agent/quote-block';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { Popover, PopoverAnchor, PopoverContent } from '../../../ui/popover';
import { showToast } from '../../../ui/toast';
import { pageAnchor } from './BrowserPages';
import { browserClient } from './client';
import type { PageView } from './store';

export type CommentTargetsProps = { comment: ChatComment; onDone: () => void };
type Box = NonNullable<Awaited<ReturnType<typeof browserClient.inspectElement>>>;
const focusPicker = (node: HTMLDivElement | null) => node?.focus({ preventScroll: true });

// 遮罩接管点击，网页链接不会被激活。批注、会话名和草稿始终留在应用窗口内。
export function BrowserPicker({
  tabId,
  view,
  onClose,
  CommentTargets,
}: {
  tabId: string;
  view: PageView;
  onClose: () => void;
  CommentTargets: ComponentType<CommentTargetsProps>;
}) {
  const [hover, setHover] = useState<Box | null>(null);
  const [selected, setSelected] = useState<{ box: Box; y: number } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState({ choosing: false, comment: '' });
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const reset = (event: Event) => {
      if ('isMainFrame' in event && event.isMainFrame) close();
    };
    view.addEventListener('did-start-navigation', reset);
    return () => view.removeEventListener('did-start-navigation', reset);
  }, [view]);

  const inspect = (x: number, y: number, select: boolean) =>
    browserClient.inspectElement({ contentsId: view.getWebContentsId(), x, y, select });
  const highlight = useThrottledCallback(async (x: number, y: number) => {
    setHover(await inspect(x, y, false).catch(() => null));
  }, 32);
  const select = async (x: number, y: number) => {
    const box = await inspect(x, y, true).catch(() => null);
    if (!box?.text || !box.source) {
      showToast({ variant: 'neutral', title: '这里没有可引用的文字，请选择正文或表格' });
      return;
    }
    setSelected({ box, y });
  };
  const box = selected?.box ?? hover;
  // 优先像划词一样贴在选区上方或下方。选区几乎占满视口时，改用点击位置。
  const atPointer =
    selected &&
    Math.max(selected.box.top, 1 - selected.box.top - selected.box.height) * view.clientHeight <
      12 * parseFloat(getComputedStyle(document.documentElement).fontSize);
  const excerpt = selected?.box.text ?? '';
  const summary =
    excerpt.match(/^h[1-6]: (.+)$/m)?.[1] ??
    excerpt.split('\n')[0]?.replace(/^[a-z]+(?: href="[^"]*")?(?: \[[^\]]+\])*: /, '');
  const source = selected?.box.source;
  return createPortal(
    <div
      ref={focusPicker}
      tabIndex={-1}
      aria-label="网页元素选取"
      className="absolute z-20 cursor-crosshair overflow-hidden outline-none"
      style={{
        positionAnchor: pageAnchor(tabId),
        top: 'anchor(top)',
        left: 'anchor(left)',
        width: 'anchor-size(width)',
        height: 'anchor-size(height)',
      }}
      onKeyDown={(event) => {
        if (!selected && event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
      onPointerMove={(event) => {
        if (selected) return;
        const rect = event.currentTarget.getBoundingClientRect();
        highlight(
          (event.clientX - rect.left) / rect.width,
          (event.clientY - rect.top) / rect.height,
        );
      }}
      onPointerLeave={() => {
        highlight.cancel();
        setHover(null);
      }}
      onWheel={(event) => {
        if (selected) return;
        setHover(null);
        const rect = event.currentTarget.getBoundingClientRect();
        void view.sendInputEvent({
          type: 'mouseWheel',
          x: Math.round(event.clientX - rect.left),
          y: Math.round(event.clientY - rect.top),
          deltaX: -Math.round(event.deltaX),
          deltaY: -Math.round(event.deltaY),
        });
      }}
      onClick={(event) => {
        if (selected) return;
        const rect = event.currentTarget.getBoundingClientRect();
        void select(
          (event.clientX - rect.left) / rect.width,
          (event.clientY - rect.top) / rect.height,
        );
      }}
    >
      {box && (
        <div
          aria-hidden
          className="pointer-events-none absolute border border-accent bg-accent/10"
          style={{
            left: `${box.left * 100}%`,
            top: `${box.top * 100}%`,
            width: `${box.width * 100}%`,
            height: `${box.height * 100}%`,
          }}
        />
      )}
      {selected && (
        <Popover
          open
          onOpenChange={(open) => {
            if (!open) onClose();
          }}
        >
          <PopoverAnchor asChild>
            <span
              aria-hidden
              className="pointer-events-none absolute"
              style={{
                left: `${(selected.box.left + selected.box.width / 2) * 100}%`,
                top: `${(atPointer ? selected.y : selected.box.top) * 100}%`,
                height: atPointer ? 0 : `${selected.box.height * 100}%`,
              }}
            />
          </PopoverAnchor>
          <PopoverContent
            asChild
            aria-label={draft.choosing ? '添加到对话' : '网页评注'}
            className="relative flex min-w-0 flex-col bg-surface"
            collisionBoundary={view}
            side={
              (atPointer ? selected.y : selected.box.top + selected.box.height / 2) > 0.5
                ? 'top'
                : 'bottom'
            }
            sideOffset={8}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onEscapeKeyDown={(event) => {
              if (draft.choosing) {
                event.preventDefault();
                setDraft({ ...draft, choosing: false });
              }
            }}
          >
            <CommentFloat editing>
              {draft.choosing ? (
                <>
                  <div className="mb-1 flex shrink-0 items-center border-b border-line pb-1">
                    <CommentFloatAction
                      autoFocus
                      aria-label="返回编辑评注"
                      onClick={() => setDraft({ ...draft, choosing: false })}
                    >
                      <ChevronLeft /> 添加到对话
                    </CommentFloatAction>
                  </div>
                  <div className="max-h-48 overflow-y-auto">
                    <CommentTargets
                      comment={{ quote: excerpt, comment: draft.comment, source }}
                      onDone={onClose}
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="flex min-h-0 items-start gap-1 py-1 pl-2">
                    <QuoteBlock
                      className={
                        expanded
                          ? 'max-h-48 min-w-0 flex-1 self-stretch overflow-y-auto text-xs wrap-anywhere'
                          : 'my-1 min-w-0 flex-1 truncate text-xs whitespace-nowrap'
                      }
                    >
                      {expanded ? `网页元素 · ${source?.url}\n${excerpt}` : summary}
                    </QuoteBlock>
                    <Tooltip content={expanded ? '收起摘录' : '预览网页摘录'}>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="预览网页摘录"
                        aria-expanded={expanded}
                        onClick={() => setExpanded(!expanded)}
                      >
                        <ChevronDown className={expanded ? 'rotate-180' : undefined} />
                      </Button>
                    </Tooltip>
                  </div>
                  <CommentInput
                    className="shrink-0"
                    initial={draft.comment}
                    submitLabel="添加到对话"
                    onSubmit={(comment) => setDraft({ choosing: true, comment })}
                    onCancel={onClose}
                  />
                </>
              )}
            </CommentFloat>
          </PopoverContent>
        </Popover>
      )}
    </div>,
    document.body,
  );
}
