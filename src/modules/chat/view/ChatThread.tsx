import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useMessageScroll } from './use-message-scroll';
import { defaultRehypePlugins } from 'streamdown';
import { inlineFileLinks, messageMarkdown } from './message-references';
import { matchReferenceTokens, referenceLabel, savedReferenceOptions } from './reference-tokens';
import { ArrowDown, Bot, FileText, GitBranch, NotebookPen, Package, Pencil } from 'lucide-react';
import { AssistantMessage as AssistantMessageFrame } from '../../../ui/agent/assistant-message';
import { CompactionDivider } from '../../../ui/agent/compaction-divider';
import { CopyAction } from '../../../ui/agent/copy-action';
import { ErrorCard } from '../../../ui/agent/error-card';
import { MessageActions } from '../../../ui/agent/message-actions';
import { MessageChip, MessageChips } from '../../../ui/agent/message-chip';
import { ChatComments } from './ChatComments';
import { SystemMessage } from '../../../ui/agent/system-message';
import { UserMessage as UserMessageFrame, UserMessageBubble } from '../../../ui/agent/user-message';
import { UserMessageEditor } from '../../../ui/agent/user-message-editor';
import { Shimmer } from '../../../ui/shimmer';
import type { ChatComment, WorkspaceChat } from '../../../core/protocol/agent';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { useMediaQuery } from '../../../ui/hooks/use-media-query';
import { cn } from '../../../ui/lib/cn';
import { useChatTabSource } from './chat-source';
import { ReplyTrace } from './ToolTimeline';
import { BackgroundTaskContext, type BackgroundTaskState } from './task-run';
import { TaskNoticeStep } from './task-step';
import { MessageImage } from './MessageImage';
import { ReferenceIcon } from './ReferenceIcon';
import type { ChatReference } from './drafts';
import { ChatMarkdown } from './markdown';
import { useSessions, poolKey } from './sessions';
import { ReplyCommentLayer } from './reply-comment';
import { TurnChangesCard } from './TurnChangesCard';
import { ChatHistory } from './ChatHistory';

const textAnimation = { animation: 'fadeIn', sep: 'char' } as const;

/** 用户消息：编辑态在组件内部（key 随会话/索引变化时重置）。 */
function UserMessage({
  message,
  onOpenSource,
  onEdit,
  editable,
}: {
  message: WorkspaceChat['messages'][number];
  onOpenSource: ((key: string) => void) | undefined;
  onEdit: ((text: string, comments?: ChatComment[]) => void) | undefined;
  editable: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(message.content);
  const [comments, setComments] = useState<ChatComment[]>([]);
  const confirmEdit = () => {
    setEditing(false);
    onEdit?.(text.trim(), comments);
  };
  const tokens = matchReferenceTokens(message.content, savedReferenceOptions(message));
  const matched = new Set(tokens.map(({ ref }) => ref.key));
  const extra: ChatReference[] = [
    ...(message.sources ?? []).filter(({ key }) => !matched.has(key)),
    ...(message.sessions ?? [])
      .filter(({ id }) => !matched.has(id))
      .map(({ id, title }) => ({ key: id, title, kind: 'session' as const })),
  ];
  const attachments = message.attachments?.length ? (
    <MessageChips className="mb-1.5 mt-0">
      {message.attachments.map(({ name, path }, index) => (
        <MessageChip
          key={index}
          title={path ?? name}
          icon={<FileText className="size-3.5 shrink-0" />}
          onClick={path && onOpenSource ? () => onOpenSource(path) : undefined}
        >
          {name}
        </MessageChip>
      ))}
    </MessageChips>
  ) : null;
  const images = message.images?.length ? (
    <MessageChips>
      {message.images.map((image, index) => (
        <MessageImage image={image} key={image.id} number={index + 1} />
      ))}
    </MessageChips>
  ) : null;
  if (editing) {
    return (
      <UserMessageEditor
        onCancel={() => setEditing(false)}
        onChange={setText}
        onSubmit={confirmEdit}
        submitDisabled={
          !text.trim() &&
          !comments.length &&
          !message.images?.length &&
          !message.attachments?.some((file) => file.path)
        }
        value={text}
      >
        {attachments}
        {images}
        {comments.length > 0 && <ChatComments comments={comments} onChange={setComments} />}
      </UserMessageEditor>
    );
  }
  return (
    <UserMessageFrame>
      {images}
      {attachments}
      {message.comments?.length ? <ChatComments comments={message.comments} /> : null}
      {message.content || extra.length ? (
        <UserMessageBubble>
          <ChatMarkdown
            className="[&_code]:bg-transparent [&_code]:px-0 [&_pre]:bg-transparent [&_[data-streamdown=code-block]]:bg-transparent [&_[data-streamdown=code-block-header]]:bg-transparent"
            {...messageMarkdown(message.content, tokens)}
            mode="static"
          />
          {extra.map((item, index) => {
            return (
              <span
                key={index}
                title={item.key ?? item.title}
                className="me-1 inline-flex max-w-full items-baseline gap-0.5 align-baseline font-semibold text-accent-ink"
              >
                <ReferenceIcon
                  title={item.title}
                  kind={item.kind ?? 'file'}
                  className="size-3.5 shrink-0 self-center text-ink-2"
                />
                {referenceLabel(item)}
              </span>
            );
          })}
        </UserMessageBubble>
      ) : null}
      {message.materials?.length ? (
        <MessageChips>
          {message.materials.map((item, index) => (
            <div
              key={index}
              className="min-w-0 rounded-control border border-line px-3 py-2 text-sm wrap-anywhere"
            >
              <div className="text-xs text-ink-3">{item.label}</div>
              <div>{item.title}</div>
              {item.description && (
                <div className="whitespace-pre-wrap text-ink-2">{item.description}</div>
              )}
            </div>
          ))}
        </MessageChips>
      ) : null}
      <MessageActions>
        {message.content ? <CopyAction label="复制消息" text={message.content} /> : null}
        {editable && (
          <Tooltip content="编辑并重新发送">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="编辑消息"
              onClick={() => {
                setText(message.content);
                setComments(message.comments ?? []);
                setEditing(true);
              }}
            >
              <Pencil />
            </Button>
          </Tooltip>
        )}
      </MessageActions>
    </UserMessageFrame>
  );
}

/** 投影层把中断原因拼在正文（「本次执行中断：…」）：全部剥离给错误卡，只保留末条原因避免重复渲染。 */
const INTERRUPT_PREFIX = '本次执行中断：';
function splitInterrupt(parts: NonNullable<WorkspaceChat['messages'][number]['parts']>) {
  let reason: string | null = null;
  const kept: typeof parts = [];
  for (const part of parts) {
    if (part.type === 'text' && part.text.startsWith(INTERRUPT_PREFIX)) {
      reason = part.text.slice(INTERRUPT_PREFIX.length);
    } else {
      kept.push(part);
    }
  }
  return { parts: kept, reason };
}

function AssistantMessage({
  message,
  live,
  turnEnd,
  animate,
  activeTool,
  sessionId,
  reviewEnabled,
  onSaveNote,
  onFork,
  onRetry,
}: {
  message: WorkspaceChat['messages'][number];
  live: boolean;
  /** 本轮（turnId）的最后一段回复：改动卡片只挂在这里。 */
  turnEnd: boolean;
  /** 挂载时回复尚未开始：只有本次视图里新产生的正文才播渐入动画。 */
  animate: boolean;
  activeTool: string | undefined;
  /** 所属会话 id；本轮改动卡片的读取与打开动作都按它路由到冻结记录与 cwd。 */
  sessionId: string | null;
  reviewEnabled: boolean;
  onSaveNote: ((text: string) => void) | undefined;
  /** 从某个会话记录条目分支；未提供或回复没有锚点时隐藏入口。 */
  onFork: ((entryId: string) => void) | undefined;
  /** 仅最后一条回复可重试。 */
  onRetry: (() => void) | undefined;
}) {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const { replyActions } = useChatTabSource();
  const split = splitInterrupt(message.parts ?? []);
  const parts = split.parts;
  const reason = message.interrupted ? (split.reason ?? '未知错误') : null;
  const empty = !parts.some((part) =>
    part.type === 'tools' ? part.results.length > 0 : Boolean(part.text.trim()),
  );
  const tools = parts.flatMap((part) => (part.type === 'tools' ? part.results : []));
  const content = reason
    ? parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n\n')
    : message.content;

  return (
    <AssistantMessageFrame data-reply-live={live || undefined}>
      {live && empty && (
        <p className="h-7 text-sm leading-7" role="status">
          <Shimmer>正在思考</Shimmer>
        </p>
      )}
      <ReplyTrace
        key={message.startedAt}
        live={live}
        parts={parts}
        startedAt={message.startedAt}
        finishedAt={message.finishedAt}
        renderText={(text) => (
          <ChatMarkdown
            rehypePlugins={
              sessionId && text.includes(':')
                ? [...Object.values(defaultRehypePlugins), [inlineFileLinks, sessionId]]
                : undefined
            }
            mode={live ? 'streaming' : 'static'}
            isAnimating={live && !activeTool}
            animated={live && animate && !reduced ? textAnimation : false}
          >
            {text}
          </ChatMarkdown>
        )}
      />
      {reason && <ErrorCard announce={Boolean(onRetry)} onRetry={onRetry} reason={reason} />}
      {message.stopped && !live && <p className="my-2 text-sm text-ink-3">已停止</p>}
      {replyActions.map((Actions, index) => (
        <Actions key={index} tools={tools} />
      ))}
      {!live && turnEnd && sessionId && message.turnId && (
        <TurnChangesCard
          sessionId={sessionId}
          turnId={message.turnId}
          reviewEnabled={reviewEnabled}
        />
      )}
      {!live && content && (
        <MessageActions className="mt-1">
          <CopyAction label="复制回答" text={content} />
          {onSaveNote && (
            <Tooltip content="保存为笔记">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="保存为笔记"
                onClick={() => onSaveNote(content)}
              >
                <NotebookPen />
              </Button>
            </Tooltip>
          )}
          {onFork && message.entryId && (
            <Tooltip content="从这里分支为新对话">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="从这里分支"
                onClick={() => onFork(message.entryId!)}
              >
                <GitBranch />
              </Button>
            </Tooltip>
          )}
        </MessageActions>
      )}
    </AssistantMessageFrame>
  );
}

/** 远处的消息只保留高度，提问节点始终在原位，刻度可以直接定位。 */
function useHistoryRows(
  scrollRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  count: number,
) {
  // null 表示显示原文，数字记录上次量得的高度，未读过的消息先估算高度。
  const [heights, setHeights] = useState(() => new Map<number, number | null>());
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  useEffect(() => {
    const viewport = scrollRef.current;
    const content = contentRef.current;
    if (!viewport || !content || count <= 0) return;
    const rows = Array.from(content.querySelectorAll<HTMLElement>('[data-history-row]'));
    // Shift 点击可直接越过屏幕外的占位，复制前要让整个选区都有正文。
    const select = (event: Event) => {
      const selected = window.getSelection();
      const range = selected && !selected.isCollapsed ? selected.getRangeAt(0) : null;
      if (!range || !range.intersectsNode(content)) {
        setSelection(null);
        return;
      }
      const start = rows.findIndex((row) => range.intersectsNode(row));
      if (start < 0) {
        setSelection(null);
        return;
      }
      const end = rows.findLastIndex((row) => range.intersectsNode(row));
      // 连按全选与复制时，浏览器可能在 selectionchange 渲染前读取正文。
      if (event.type === 'copy') {
        if (rows.slice(start, end + 1).some((row) => !row.firstElementChild)) {
          flushSync(() => setSelection({ start, end }));
        }
        return;
      }
      setSelection((prev) => (prev?.start === start && prev.end === end ? prev : { start, end }));
    };
    document.addEventListener('selectionchange', select);
    document.addEventListener('copy', select, true);
    const observer = new IntersectionObserver(
      (entries) => {
        const changes = new Map<number, number | null>();
        for (const entry of entries) {
          const row = entry.target as HTMLElement;
          const index = Number(row.dataset.historyRow);
          if (entry.isIntersecting) {
            changes.set(index, null);
          } else if (
            row.firstElementChild &&
            !row.matches(':focus-within') &&
            !row.querySelector('[aria-expanded="true"], [data-slot="user-message-editor"]')
          ) {
            changes.set(index, entry.boundingClientRect.height);
          }
        }
        if (changes.size) setHeights((previous) => new Map([...previous, ...changes]));
      },
      { root: viewport, rootMargin: '75% 0px' },
    );
    // 上方占位换成实际高度后，保持正在读的那一行不动。
    const sizes = new Map<Element, number>();
    const resize = new ResizeObserver((entries) => {
      const line = viewport.scrollTop + parseFloat(getComputedStyle(content).paddingTop) + 1;
      let shift = 0;
      for (const entry of entries) {
        const row = entry.target as HTMLElement;
        const before = sizes.get(row);
        const after = entry.borderBoxSize[0]!.blockSize;
        if (before !== undefined && row.offsetTop + before <= line + shift) shift += after - before;
        sizes.set(row, after);
      }
      if (shift) viewport.scrollTop += shift;
    });
    for (const row of rows) {
      observer.observe(row);
      resize.observe(row);
    }
    return () => {
      document.removeEventListener('selectionchange', select);
      document.removeEventListener('copy', select, true);
      observer.disconnect();
      resize.disconnect();
    };
  }, [count, scrollRef, contentRef]);
  return (index: number) =>
    index >= count || (selection && index >= selection.start && index <= selection.end)
      ? null
      : heights.get(index);
}

export function ChatThread({
  chat,
  onOpenSource,
  onSaveNote,
  onEditLast,
  onFork,
  onSidechat,
  draftKey,
  footer,
}: {
  chat: WorkspaceChat;
  /** 回复评论落进的草稿键；默认是会话自己的草稿。 */
  draftKey?: string | null;
  onOpenSource?: (key: string) => void;
  onSaveNote?: (text: string) => void;
  onEditLast?: (text: string, comments?: ChatComment[]) => void;
  onFork?: (entryId: string) => void;
  onSidechat?: (quote: string) => void;
  footer?: ReactNode;
}) {
  const title = useSessions(
    (state) =>
      state.lists[poolKey(chat.projectId)]?.find((session) => session.id === chat.sessionId)
        ?.title ?? (chat.sessionId ? '聊天回复' : '旁问'),
  );
  const replyDraftKey = draftKey === undefined ? chat.sessionId : draftKey;
  const messages = chat.messages;
  const streaming = Boolean(chat.running);
  // 切走标签会卸载整棵消息树；挂载时已有正文的运行中回复，旧正文不再重播渐入动画。
  const [resumedReplyAt] = useState(() => {
    const last = chat.messages.at(-1);
    return chat.running && last?.role === 'assistant' && last.content.trim()
      ? last.startedAt
      : undefined;
  });

  const lastUserIndex = messages.findLastIndex((message) => message.role === 'user');

  // 插队把一轮切成多段回复，它们共用 turnId；本轮改动卡片只挂在最后一段。
  const turnEnds = new Map<string, number>();
  messages.forEach((message, index) => {
    if (message.role === 'assistant' && message.turnId) turnEnds.set(message.turnId, index);
  });

  const replyStartedAt = messages[lastUserIndex + 1]?.startedAt;
  const { scrollRef, contentRef, atBottom, pauseFollowing, scrollToBottom } = useMessageScroll(
    `${chat.sessionId}:${lastUserIndex}:${replyStartedAt ?? ''}`,
  );

  // 最近约六轮直接显示，打开对话时首屏和生成中的消息无需等待观察器。
  const historyCount = Math.max(0, messages.length - 12);
  const rowHeight = useHistoryRows(scrollRef, contentRef, historyCount);

  // 重试＝以最后一条用户消息原文重发（编辑重发同一路径，Pi 会话树保留失败分支）。
  const lastUser = lastUserIndex >= 0 ? messages[lastUserIndex] : undefined;
  const retry =
    onEditLast && lastUser ? () => onEditLast(lastUser.content, lastUser.comments) : undefined;
  const backgroundTasks: BackgroundTaskState = {
    running: new Map((chat.tasks ?? []).map((task) => [task.id, task.startedAt])),
    finished: new Map(
      messages.flatMap((message) =>
        message.task
          ? [
              [
                message.task.taskId,
                {
                  status: message.task.status,
                  durationMs: message.task.durationMs,
                  exitCode: message.task.exitCode,
                  body: message.content,
                },
              ] as const,
            ]
          : [],
      ),
    ),
  };

  return (
    <div className="relative min-h-0 flex-1">
      {chat.sessionId && !chat.subagent && (
        <ChatHistory
          messages={messages}
          scrollRef={scrollRef}
          contentRef={contentRef}
          onJump={pauseFollowing}
        />
      )}
      <div
        ref={scrollRef}
        className="size-full overflow-y-auto scrollbar-gutter-stable [overflow-anchor:none]"
        aria-label="对话消息"
        // 展开过程细节时暂停贴底：内容变高不应把用户正在看的那一行推走。
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).closest('[data-trace-toggle]')) pauseFollowing();
        }}
      >
        <div
          ref={contentRef}
          className={cn(
            'relative mx-auto w-full max-w-chat px-4 py-4',
            footer && 'flex min-h-full flex-col justify-between pb-0',
          )}
        >
          <div>
            <BackgroundTaskContext value={backgroundTasks}>
              {/* 消息按会话和位置复用，只在末尾追加或截断。 */}
              {messages.map((message, index) => {
                const question = message.role === 'user' && !chat.subagent;
                const height = rowHeight(index);
                return (
                  <div
                    key={`${chat.sessionId}:${index}`}
                    data-chat-question={question ? '' : undefined}
                    data-history-row={index < historyCount ? index : undefined}
                    className={cn(
                      'flow-root scroll-mt-4',
                      height === undefined && (question ? 'h-24' : 'h-40'),
                    )}
                    style={{ height: height ?? undefined }}
                  >
                    {height !== null ? null : message.compacted ? (
                      <CompactionDivider />
                    ) : message.task ? (
                      <TaskNoticeStep content={message.content} task={message.task} />
                    ) : message.extension ? (
                      <SystemMessage
                        icon={<Package />}
                        label={`扩展 · ${message.extension.customType}`}
                      >
                        <ChatMarkdown className="text-sm" mode="static">
                          {message.content}
                        </ChatMarkdown>
                      </SystemMessage>
                    ) : message.role === 'user' && chat.subagent ? (
                      // 子会话里的「用户消息」是主 Agent 写的任务说明，不该像用户本人发的。
                      <SystemMessage icon={<Bot />} label="主 Agent 交给它的任务">
                        <ChatMarkdown className="text-sm" mode="static">
                          {message.content}
                        </ChatMarkdown>
                      </SystemMessage>
                    ) : message.role === 'user' ? (
                      <UserMessage
                        message={message}
                        onOpenSource={onOpenSource}
                        onEdit={onEditLast}
                        editable={index === lastUserIndex && !streaming && onEditLast !== undefined}
                      />
                    ) : (
                      <AssistantMessage
                        sessionId={chat.sessionId}
                        reviewEnabled={chat.projectId != null}
                        onRetry={index === messages.length - 1 && !streaming ? retry : undefined}
                        live={streaming && index === messages.length - 1}
                        turnEnd={
                          message.turnId !== undefined && turnEnds.get(message.turnId) === index
                        }
                        animate={message.startedAt !== resumedReplyAt}
                        message={message}
                        activeTool={chat.activeTool}
                        onSaveNote={onSaveNote}
                        onFork={streaming ? undefined : onFork}
                      />
                    )}
                  </div>
                );
              })}
            </BackgroundTaskContext>
            {chat.compacting && <CompactionDivider pending />}
          </div>
          {footer ? (
            <div className="pointer-events-none sticky bottom-0 z-10 w-full">
              {!atBottom && messages.length > 0 && (
                <Button
                  aria-label="回到底部"
                  className="pointer-events-auto absolute bottom-full left-1/2 mb-1 -translate-x-1/2 rounded-full text-ink-2 shadow-raised dark:bg-raised dark:hover:bg-raised dark:hover:brightness-125"
                  onClick={scrollToBottom}
                  size="icon-md"
                  variant="outline"
                >
                  <ArrowDown className="size-4" strokeWidth={1.8} />
                </Button>
              )}
              {footer}
            </div>
          ) : null}
        </div>
      </div>
      {!footer && !atBottom && messages.length > 0 && (
        <Button
          aria-label="回到底部"
          className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full text-ink-2 shadow-raised dark:bg-raised dark:hover:bg-raised dark:hover:brightness-125"
          onClick={scrollToBottom}
          size="icon-md"
          variant="outline"
        >
          <ArrowDown className="size-4" strokeWidth={1.8} />
        </Button>
      )}
      {replyDraftKey && (
        <ReplyCommentLayer
          draftKey={replyDraftKey}
          projectId={chat.projectId}
          title={title}
          onSidechat={onSidechat}
          scrollRef={scrollRef}
        />
      )}
    </div>
  );
}
