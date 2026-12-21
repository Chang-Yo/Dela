import { useEffect, useState } from 'react';
import { Lightbulb } from 'lucide-react';
import { Button } from '@dela/ui/button';
import { Alert } from '../../../ui/alert';
import { Shimmer } from '../../../ui/shimmer';
import { useMediaQuery } from '../../../ui/hooks/use-media-query';
import { createClient, errorMessage, subscribe } from '@dela/platform/contract';
import { FloatWindow } from '../../../ui/agent/float-window';
import { SelectionFloat } from '../../../ui/selection-float';
import { useChatTabSource } from './chat-source';
import { useMessageScroll } from './use-message-scroll';
import { ChatMarkdown } from './markdown';
import { acceptReplyComment } from './reply-comment';
import { chatContract } from '../contract';
import type { SelectionContext } from '@dela/platform/protocol/selection';

const explainClient = createClient(chatContract, window.dela?.bridge);
const textAnimation = { animation: 'fadeIn', sep: 'char' } as const;

export function SelectionExplanation({
  title,
  selection,
  context,
  entryId,
  onClose,
}: {
  title: string;
  selection: string;
  context: SelectionContext;
  entryId?: string;
  onClose: () => void;
}) {
  const { MomentActions } = useChatTabSource();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const { scrollRef, contentRef } = useMessageScroll('selection-explanation', busy, !collapsed);

  useEffect(() => {
    const lifecycle = new AbortController();
    const unsubscribe = subscribe(
      chatContract,
      window.dela?.bridge,
      'selectionExplanation',
      (event) => {
        if (event.requestId === requestId) setText(event.text);
      },
    );
    void explainClient
      .explainSelection({
        requestId,
        title: title.slice(0, 300),
        context,
        entryId,
      })
      .then((answer) => {
        if (lifecycle.signal.aborted) return;
        setText(answer.text);
        setStopped(answer.stopped);
      })
      .catch((cause) => {
        if (!lifecycle.signal.aborted) setError(errorMessage(cause));
      })
      .finally(() => {
        if (!lifecycle.signal.aborted) setBusy(false);
      });
    return () => {
      lifecycle.abort();
      unsubscribe();
      void explainClient.cancelExplanation(requestId).catch(() => {});
    };
  }, [requestId, title, context, entryId]);

  return (
    <FloatWindow
      label="解释"
      title={
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink-2">
          <Lightbulb className="size-3.5 shrink-0" />
          <span className="truncate">解释 · 关闭后不保留</span>
          {busy && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-success" />}
        </span>
      }
      collapsed={collapsed}
      onCollapsedChange={setCollapsed}
      onClose={onClose}
      closeTitle="关闭（内容不保留）"
    >
      {context.truncated && <Alert tone="neutral">选中文字超过 2000 字，仅发送开头部分。</Alert>}
      {selection && (
        <blockquote className="mx-3 mt-3 max-h-24 shrink-0 overflow-y-auto border-l-2 border-line-strong pl-3 text-xs leading-relaxed text-ink-3">
          {selection}
        </blockquote>
      )}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          className="size-full overflow-y-auto overscroll-contain [overflow-anchor:none]"
          aria-label="解释内容"
        >
          <div ref={contentRef} className="px-4 py-3 text-sm leading-7 wrap-anywhere">
            {error && <Alert role="alert">{error}</Alert>}
            {text ? (
              <div
                className="font-content"
                data-assistant-body
                data-reply-live={busy ? true : undefined}
              >
                <ChatMarkdown
                  mode={busy ? 'streaming' : 'static'}
                  isAnimating={busy}
                  animated={busy && !reduced ? textAnimation : false}
                >
                  {text}
                </ChatMarkdown>
              </div>
            ) : busy ? (
              <p role="status">
                <Shimmer>正在解释</Shimmer>
              </p>
            ) : null}
            {stopped && <p className="mt-2 text-ink-3">已停止</p>}
          </div>
        </div>
        {MomentActions && (
          <SelectionFloat rootRef={scrollRef} accept={acceptReplyComment}>
            {(target, { editing, setEditing, close }) => (
              <MomentActions
                target={{ entryId }}
                quote={target.quote}
                source={`解释：${title}`}
                editing={editing}
                onEditingChange={setEditing}
                onDone={close}
              />
            )}
          </SelectionFloat>
        )}
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2 px-3 pb-3">
        {busy ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void explainClient
                .cancelExplanation(requestId)
                .catch((cause) => setError(errorMessage(cause)))
            }
          >
            停止
          </Button>
        ) : error ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setText('');
              setError(null);
              setStopped(false);
              setBusy(true);
              setRequestId(crypto.randomUUID());
            }}
          >
            重试
          </Button>
        ) : null}
      </div>
    </FloatWindow>
  );
}
