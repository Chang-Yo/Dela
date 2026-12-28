import {
  createContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type DragEvent,
  type RefObject,
} from 'react';
import type { ChatComment } from '../../../core/protocol/agent';
import { explorerFileDragType } from '../../workspace/view';
import { cn } from '../../../ui/lib/cn';
import { useChatTabSource } from './chat-source';

type ChatDrop =
  | { files: File[] }
  | { entryIds: string[]; projectId: string | null }
  | { web: ChatComment };

// 每个对话（包括旁问）只把落点交给自身的输入框，避免按窗口焦点猜测目标会话。
export const ChatDropContext = createContext<RefObject<((drop: ChatDrop) => void) | null> | null>(
  null,
);

export function ChatDropArea({
  projectId,
  disabled,
  className,
  children,
  ...props
}: ComponentProps<'div'> & { projectId: string | null; disabled?: boolean }) {
  const { draggedTab } = useChatTabSource();
  const receive = useRef<((drop: ChatDrop) => void) | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  useEffect(() => {
    if (!hint) return;
    const clear = () => setHint(null);
    window.addEventListener('dragend', clear, true);
    window.addEventListener('drop', clear, true);
    return () => {
      window.removeEventListener('dragend', clear, true);
      window.removeEventListener('drop', clear, true);
    };
  }, [hint]);

  const handle = (event: DragEvent<HTMLDivElement>) => {
    const target = (event.target as Element).closest('[data-chat-drop]');
    if (disabled || event.defaultPrevented || target !== event.currentTarget || !receive.current) {
      setHint(null);
      return;
    }
    const data = event.dataTransfer;
    const tab = draggedTab?.(data);
    const explorer = data.types.includes(explorerFileDragType);
    if (!tab && !explorer && !data.types.includes('Files') && !data.files.length) return;
    event.preventDefault();
    event.stopPropagation();
    data.dropEffect = 'copy';
    if (event.type === 'dragover') {
      setHint(
        tab && 'web' in tab
          ? '松开以引用网页标签'
          : tab || explorer
            ? '松开以引用文件'
            : '松开以添加图片或附件',
      );
      return;
    }
    setHint(null);
    if (tab && 'web' in tab) receive.current(tab);
    else if (tab || explorer) {
      const entryIds = tab
        ? [tab.entryId]
        : data.getData(explorerFileDragType).split('\n').filter(Boolean);
      receive.current({ entryIds, projectId });
    } else if (data.files.length) receive.current({ files: Array.from(data.files) });
  };
  return (
    <div
      {...props}
      className={cn('relative flex min-h-0 min-w-0 flex-1 flex-col', className)}
      data-chat-drop={disabled ? undefined : ''}
      onDragOverCapture={handle}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHint(null);
      }}
      onDropCapture={handle}
    >
      <ChatDropContext.Provider value={receive}>{children}</ChatDropContext.Provider>
      {hint && (
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-card bg-accent-tint ring-1 ring-inset ring-accent/30">
          <span className="floating-panel rounded-control bg-surface px-3 py-2 text-sm text-ink shadow-overlay">
            {hint}
          </span>
        </div>
      )}
    </div>
  );
}
