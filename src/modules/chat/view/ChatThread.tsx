import { useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { defaultRehypePlugins } from 'streamdown';
import { inlineMessageReferences } from './message-references';
import { matchReferenceTokens, savedReferenceOptions } from './reference-tokens';
import { ArrowDown, Bot, FileText, GitBranch, NotebookPen, Package, Pencil } from 'lucide-react';
import { AssistantMessage as AssistantMessageFrame } from '../../../ui/agent/assistant-message';
import { CompactionDivider } from '../../../ui/agent/compaction-divider';
import { CopyAction } from '../../../ui/agent/copy-action';
import { ErrorCard } from '../../../ui/agent/error-card';
import { MessageActions } from '../../../ui/agent/message-actions';
import { MessageChip, MessageChips } from '../../../ui/agent/message-chip';
import { MessageComments } from '../../../ui/agent/message-comments';
import { SystemMessage } from '../../../ui/agent/system-message';
import { UserMessage as UserMessageFrame, UserMessageBubble } from '../../../ui/agent/user-message';
import { UserMessageEditor } from '../../../ui/agent/user-message-editor';
import { Shimmer } from '../../../ui/shimmer';
import type { ChatComment, WorkspaceChat } from '../../../core/protocol/agent';
import { Button } from '../../../ui/button';
import { useMediaQuery } from '../../../ui/hooks/use-media-query';
import { cn } from '../../../ui/lib/cn';
import { useChatTabSource } from './chat-source';
import { ReplyTrace } from './ToolTimeline';
import { BackgroundTaskContext, type BackgroundTaskState } from './task-run';
import { TaskNoticeStep } from './task-step';
import { MessageImage } from './MessageImage';
import { ReferenceIcon } from './ReferenceIcon';
import { ChatMarkdown } from './markdown';
import { ReplyCommentLayer } from './reply-comment';
import { TurnChangesCard } from './TurnChangesCard';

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
  onEdit: (text: string) => void;
  editable: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(message.content);
  const confirmEdit = () => {
    setEditing(false);
    onEdit(text.trim());
  };
  const options = savedReferenceOptions(message);
  const matched = new Set(matchReferenceTokens(message.content, options).map(({ ref }) => ref.key));
  const extra = [
    ...(message.sources ?? []).filter(({ key }) => !matched.has(key)),
    ...(message.sessions ?? [])
      .filter(({ id }) => !matched.has(id))
      .map(({ id, title }) => ({ key: id, title, session: true })),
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
          !text.trim() && !message.images?.length && !message.attachments?.some((file) => file.path)
        }
        value={text}
      >
        {attachments}
        {images}
      </UserMessageEditor>
    );
  }
  return (
    <UserMessageFrame>
      {images}
      {attachments}
      {message.comments?.length ? <MessageComments comments={message.comments} /> : null}
      {message.content || extra.length ? (
        <UserMessageBubble>
          <ChatMarkdown
            className="[&_code]:bg-transparent [&_code]:px-0 [&_pre]:bg-transparent [&_[data-streamdown=code-block]]:bg-transparent [&_[data-streamdown=code-block-header]]:bg-transparent"
            {...(options.length
              ? {
                  rehypePlugins: [
                    ...Object.values(defaultRehypePlugins),
                    inlineMessageReferences(options),
                  ],
                }
              : {})}
            mode="static"
          >
            {message.content}
          </ChatMarkdown>
          {extra.map((item, index) => {
            const session = 'session' in item;
            return (
              <span
                key={index}
                title={item.key ?? item.title}
                className="me-1 inline-flex max-w-full items-baseline gap-1 align-baseline font-medium"
              >
                <ReferenceIcon
                  title={item.title}
                  session={session}
                  className="size-3.5 shrink-0 self-center"
                />
                {item.title}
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
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="编辑消息"
            onClick={() => {
              setText(message.content);
              setEditing(true);
            }}
            title="编辑并重新发送"
          >
            <Pencil />
          </Button>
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
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="保存为笔记"
              onClick={() => onSaveNote(content)}
              title="保存为笔记"
            >
              <NotebookPen />
            </Button>
          )}
          {onFork && message.entryId && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="从这里分支"
              onClick={() => onFork(message.entryId!)}
              title="从这里分支为新对话"
            >
              <GitBranch />
            </Button>
          )}
        </MessageActions>
      )}
    </AssistantMessageFrame>
  );
}

export function ChatThread({
  chat,
  onOpenSource,
  onSaveNote,
  onEditLast,
  onFork,
  onSidechat,
  draftKey,
  topInset = false,
  footer,
}: {
  chat: WorkspaceChat;
  onSidechat?: (quote: string) => void;
  /** 回复评论落进的草稿键；默认是会话自己的草稿。 */
  draftKey?: string | null;
  onOpenSource?: (key: string) => void;
  onSaveNote?: (text: string) => void;
  onEditLast?: (text: string, comments?: ChatComment[]) => void;
  onFork?: (entryId: string) => void;
  topInset?: boolean;
  footer?: ReactNode;
}) {
  const replyDraftKey = draftKey === undefined ? chat.sessionId : draftKey;
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const followBottom = useRef(false);
  const [atBottom, setAtBottom] = useState(true);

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

  // 以一行正文高度作为到底部容差，避免固定像素阈值随字号失效；行高只读一次后缓存，
  // 内容尺寸变化（含字号设置改变引发的重排）时在 resize 中失效重算。
  const lineHeightRef = useRef(0);
  const lastScrollTop = useRef(0);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (!lineHeightRef.current) {
      const style = getComputedStyle(el);
      lineHeightRef.current = parseFloat(style.lineHeight) || parseFloat(style.fontSize);
    }
    const atBottomNow = el.scrollHeight - el.scrollTop - el.clientHeight <= lineHeightRef.current;
    setAtBottom(atBottomNow);
    // 跟随只由滚动位置驱动：滚轮/触摸/键盘/滚动条的用户滚动都触发 scroll 事件——上滚
    // 退出跟随，回到容差内的底部恢复跟随；展开过程另由用户事件暂停跟随。
    if (atBottomNow) followBottom.current = true;
    else if (el.scrollTop < lastScrollTop.current) followBottom.current = false;
    lastScrollTop.current = el.scrollTop;
  };
  const syncScroll = useEffectEvent(onScroll);

  const anchoredKey = useRef<string | null>(null);
  const replyStartedAt = messages[lastUserIndex + 1]?.startedAt;
  useLayoutEffect(() => {
    const viewport = scrollRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;
    // 回合身份 = 会话 + 最后一条用户消息索引 + 回复行 startedAt：editLast 按同索引
    // 整表重发时回复行重建（startedAt 更新），据此重新锚定；流式增长不动这个键。
    const key = `${chat.sessionId}:${lastUserIndex}:${replyStartedAt ?? ''}`;
    if (anchoredKey.current !== key) {
      anchoredKey.current = key;
      followBottom.current = streaming;
      viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'instant' });
    }
    const resize = () => {
      lineHeightRef.current = 0;
      if (followBottom.current) viewport.scrollTop = viewport.scrollHeight;
      syncScroll();
    };
    resize();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resize);
    });
    observer.observe(content);
    observer.observe(viewport);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [chat.sessionId, lastUserIndex, replyStartedAt, streaming]);

  const handleEditLast = (text: string) => onEditLast?.(text);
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
      <div
        ref={scrollRef}
        className="size-full overflow-y-auto [overflow-anchor:none]"
        aria-label="对话消息"
        onScroll={onScroll}
        // 展开过程细节时暂停贴底：内容变高不应把用户正在看的那一行推走。
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).closest('[data-trace-toggle]'))
            followBottom.current = false;
        }}
      >
        <div
          ref={contentRef}
          className={cn(
            'relative mx-auto w-full max-w-chat px-4 py-4',
            footer && 'flex min-h-full flex-col justify-between pb-0',
            topInset && 'pt-14',
          )}
        >
          <div>
            <BackgroundTaskContext value={backgroundTasks}>
              {/* 消息无稳定 id，key 用 sessionId:index：依赖列表 append-only（editLast 截断重发按同索引整表替换），勿在中间插入/删除。 */}
              {messages.map((message, index) =>
                message.compacted ? (
                  <CompactionDivider key={`${chat.sessionId}:${index}`} />
                ) : message.task ? (
                  <TaskNoticeStep
                    content={message.content}
                    key={`${chat.sessionId}:${index}`}
                    task={message.task}
                  />
                ) : message.extension ? (
                  <SystemMessage
                    icon={<Package />}
                    label={`扩展 · ${message.extension.customType}`}
                    key={`${chat.sessionId}:${index}`}
                  >
                    <ChatMarkdown className="text-sm" mode="static">
                      {message.content}
                    </ChatMarkdown>
                  </SystemMessage>
                ) : message.role === 'user' && chat.subagent ? (
                  // 子会话里的「用户消息」是主 Agent 写的任务说明，不该像用户本人发的。
                  <SystemMessage
                    icon={<Bot />}
                    key={`${chat.sessionId}:${index}`}
                    label="主 Agent 交给它的任务"
                  >
                    <ChatMarkdown className="text-sm" mode="static">
                      {message.content}
                    </ChatMarkdown>
                  </SystemMessage>
                ) : message.role === 'user' ? (
                  <UserMessage
                    key={`${chat.sessionId}:${index}`}
                    message={message}
                    onOpenSource={onOpenSource}
                    onEdit={handleEditLast}
                    editable={index === lastUserIndex && !streaming && onEditLast !== undefined}
                  />
                ) : (
                  <AssistantMessage
                    key={`${chat.sessionId}:${index}`}
                    sessionId={chat.sessionId}
                    reviewEnabled={chat.projectId != null}
                    onRetry={index === messages.length - 1 && !streaming ? retry : undefined}
                    live={streaming && index === messages.length - 1}
                    turnEnd={message.turnId !== undefined && turnEnds.get(message.turnId) === index}
                    animate={message.startedAt !== resumedReplyAt}
                    message={message}
                    activeTool={chat.activeTool}
                    onSaveNote={onSaveNote}
                    onFork={streaming ? undefined : onFork}
                  />
                ),
              )}
            </BackgroundTaskContext>
            {chat.compacting && <CompactionDivider pending />}
          </div>
          {footer}
        </div>
      </div>
      {!atBottom && messages.length > 0 && (
        <Button
          aria-label="回到底部"
          className={cn(
            'absolute left-1/2 z-10 -translate-x-1/2 rounded-full text-ink-2 shadow-raised',
            footer ? 'bottom-24' : 'bottom-3',
          )}
          onClick={() => {
            followBottom.current = true;
            const el = scrollRef.current;
            const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            el?.scrollTo({
              top: el.scrollHeight,
              behavior: reduced ? 'auto' : 'smooth',
            });
          }}
          size="icon-md"
          variant="outline"
        >
          <ArrowDown className="size-4" strokeWidth={1.8} />
        </Button>
      )}
      {replyDraftKey && (
        <ReplyCommentLayer draftKey={replyDraftKey} onSidechat={onSidechat} scrollRef={scrollRef} />
      )}
    </div>
  );
}
