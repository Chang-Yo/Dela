import { useRef, useState } from 'react';
import { Button } from '@kynthos/ui/Button';
import { useDismissOnOutsidePointer } from '../../ui/hooks/use-dismiss-on-outside-pointer';
import { Archive, Pin, PinOff } from 'lucide-react';
import type { RunStatus } from '@dela-agent/platform/protocol/agent';
import { cn } from '@dela-internal/components/lib/cn';
import { useSessionRunStatus, updateSession } from '../../modules/chat/view';
import { showToast } from '@dela-internal/components/toaster';
import { SessionMarker } from '../../bootstrap/views';
import { navSubRow, rowActions, rowPin } from './nav-styles';
import { errorMessage } from '@dela-agent/platform/contract';

export interface NavSessionSummary {
  id: string;
  title: string;
  updatedAt: string;
  pinned?: boolean;
}
export type SessionRunBadge = RunStatus | null;
const badgeVisual: Record<RunStatus, { className: string; label: string }> = {
  pending: { className: 'bg-accent animate-pulse', label: '等待运行' },
  running: { className: 'bg-accent animate-pulse', label: '运行中' },
  waiting_input: { className: 'bg-warning', label: '等待输入' },
  completed: { className: 'bg-success', label: '已完成' },
  failed: { className: 'bg-danger', label: '运行失败' },
  stopped: { className: 'bg-ink-3', label: '已停止' },
  interrupted: { className: 'bg-ink-3', label: '已中断' },
};
export function SessionRow({
  session,
  active = false,
  onOpen,
  onDelete,
}: {
  session: NavSessionSummary;
  badge?: SessionRunBadge;
  active?: boolean;
  onOpen: (id: string) => void;
  onDelete?: (id: string) => void | Promise<void>;
}) {
  const title = session.title || '新对话';
  const titleText = useRef<HTMLSpanElement>(null);
  const badge = useSessionRunStatus(session.id);
  const visual = badge === null ? null : badgeVisual[badge];
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  useDismissOnOutsidePointer(confirming, '[data-archive-confirm]', () => setConfirming(false), {
    escape: true,
  });
  const change = async (archive: boolean) => {
    if (busy) return;
    if (archive && !confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    setBusy(true);
    try {
      if (archive) {
        if (onDelete) await onDelete(session.id);
      } else await updateSession(session.id, { pinned: !session.pinned });
    } catch (cause) {
      showToast({ variant: 'error', title: '会话操作失败', description: errorMessage(cause) });
    }
    setBusy(false);
  };
  return (
    <div className={navSubRow(active)}>
      <Button
        className={rowPin}
        variant="ghost"
        size="icon-xs"
        disabled={busy}
        aria-label={`${session.pinned ? '取消置顶' : '置顶'} ${title}`}
        title={session.pinned ? '取消置顶' : '置顶'}
        onClick={() => void change(false)}
      >
        {session.pinned ? <PinOff /> : <Pin />}
      </Button>
      <button
        aria-current={active ? 'page' : undefined}
        className={cn(
          'flex h-full min-w-0 flex-1 items-center gap-2 rounded-control text-left focus-visible:-outline-offset-2 focus-visible:outline-accent',
          onDelete && !confirming && 'group-hover:pr-6 group-focus-within:pr-6 max-md:pr-6',
        )}
        onClick={() => onOpen(session.id)}
        onPointerEnter={(event) => {
          const text = titleText.current;
          if (event.pointerType !== 'mouse' || !text?.parentElement) return;
          const overflow = text.offsetWidth - text.parentElement.clientWidth;
          if (overflow <= 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches)
            return;
          // 按每秒 50 像素滚动到标题末尾。
          text.animate(
            { transform: ['translateX(0)', `translateX(-${overflow}px)`] },
            { delay: 300, duration: overflow * 20, fill: 'forwards' },
          );
        }}
        onPointerLeave={() => titleText.current?.getAnimations().forEach((a) => a.cancel())}
        type="button"
      >
        {SessionMarker && <SessionMarker sessionId={session.id} />}
        {visual && (
          <span
            role="img"
            aria-label={visual.label}
            className={cn('size-1.5 shrink-0 rounded-full', visual.className)}
          />
        )}
        <span className={cn('sidebar-title min-w-0 flex-1 text-sm', active && 'font-medium')}>
          <span key={title} ref={titleText} className="block w-max">
            {title}
          </span>
        </span>
        {session.pinned && <Pin className="size-3 shrink-0 text-ink-3" aria-label="已置顶" />}
      </button>
      {confirming ? (
        <Button
          data-archive-confirm=""
          size="sm"
          variant="danger"
          className="h-6 px-2 text-xs"
          disabled={busy}
          onBlur={() => setConfirming(false)}
          onClick={() => void change(true)}
        >
          确认归档
        </Button>
      ) : (
        <div className={cn(rowActions, active ? 'bg-selected' : 'bg-page group-hover:bg-hover')}>
          {onDelete && (
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={busy}
              aria-label={`归档 ${title}`}
              title="归档对话"

              onClick={() => void change(true)}
            >
              <Archive />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
