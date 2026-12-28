import { useRef, useState } from 'react';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { StatusDot } from '../../../ui/status-dot';
import { useDismissOnOutsidePointer } from '../../../ui/hooks/use-dismiss-on-outside-pointer';
import { Archive, Clock, Pin, PinOff } from 'lucide-react';
import type { RunStatus } from '../../../core/protocol/agent';
import { cn } from '../../../ui/lib/cn';
import { useSessionRunStatus, updateSession } from '../../../modules/chat/view';
import { showToast } from '../../../ui/toast';
import { navSubRow, rowActions, rowPin } from './nav-styles';
import { errorMessage } from '../../../core/protocol/contract';

export interface NavSessionSummary {
  id: string;
  title: string;
  updatedAt: string;
  pinned?: boolean;
}
export type SessionRunBadge = RunStatus | null;
const badgeVisual: Record<
  RunStatus,
  { tone: 'accent' | 'warning' | 'success' | 'danger' | 'neutral'; pulse?: boolean; label: string }
> = {
  pending: { tone: 'accent', pulse: true, label: '等待运行' },
  running: { tone: 'accent', pulse: true, label: '运行中' },
  waiting_input: { tone: 'warning', label: '等待输入' },
  completed: { tone: 'success', label: '已完成' },
  failed: { tone: 'danger', label: '运行失败' },
  stopped: { tone: 'neutral', label: '已停止' },
  interrupted: { tone: 'neutral', label: '已中断' },
};
export function SessionRow({
  session,
  scheduled = false,
  active = false,
  onOpen,
  onDelete,
}: {
  session: NavSessionSummary;
  scheduled?: boolean;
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
        if (onDelete) {
          await onDelete(session.id);
          showToast({
            variant: 'success',
            title: '已归档对话',
            description: '可在「设置 › 已归档对话」中恢复。',
          });
        }
      } else await updateSession(session.id, { pinned: !session.pinned });
    } catch (cause) {
      showToast({ variant: 'error', title: '会话操作失败', description: errorMessage(cause) });
    }
    setBusy(false);
  };
  return (
    <div className={navSubRow(active)}>
      <Tooltip content={session.pinned ? '取消置顶' : '置顶'}>
        <Button
          className={rowPin}
          variant="ghost"
          size="icon-xs"
          disabled={busy}
          aria-label={`${session.pinned ? '取消置顶' : '置顶'} ${title}`}
          onClick={() => void change(false)}
        >
          {session.pinned ? <PinOff /> : <Pin />}
        </Button>
      </Tooltip>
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
        {scheduled && <Clock className="size-3 shrink-0 text-ink-3" aria-label="定时任务会话" />}
        {visual && <StatusDot label={visual.label} pulse={visual.pulse} tone={visual.tone} />}
        <span className={cn('sidebar-title min-w-0 flex-1 text-sm', active && 'font-medium')}>
          <span key={title} ref={titleText} className="block w-max">
            {title}
          </span>
        </span>
        {session.pinned && <Pin className="size-3 shrink-0 text-ink-3" aria-label="已置顶" />}
      </button>
      {confirming ? (
        <Button
          autoFocus
          data-archive-confirm=""
          size="xs"
          variant="destructive"
          disabled={busy}
          onBlur={() => setConfirming(false)}
          onClick={() => void change(true)}
        >
          确认归档
        </Button>
      ) : (
        <div className={rowActions}>
          {onDelete && (
            <Tooltip content="归档对话">
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={busy}
                aria-label={`归档 ${title}`}
                onClick={() => void change(true)}
              >
                <Archive />
              </Button>
            </Tooltip>
          )}
        </div>
      )}
    </div>
  );
}
