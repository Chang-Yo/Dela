// 旁问面板：浮在会话视图右上角的临时对话，虚线边框与标题提示「关闭后不保留」，和主会话的标签、
// 列表都区分开。草稿以 `sidechat:<主会话 id>` 为键（与会话草稿共用存储），附件在面板里各自暂存。
import { useEffect, useEffectEvent, useState } from 'react';
import { MessageCircleDashed, MessageCircleQuestion, SquareArrowOutUpRight } from 'lucide-react';
import type { ChatMediaView, WorkspaceChat } from '../../../core/protocol/agent';
import { agentClient } from './client';
import { EmptyState } from '../../../ui/empty-state';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { StatusDot } from '../../../ui/status-dot';
import { FloatWindow } from '../../../ui/agent/float-window';
import { showToast } from '../../../ui/toast';
import { useChatTabSource } from './chat-source';
import { useSessions } from './sessions';
import { ChatComposer } from './ChatComposer';
import { ChatDropArea } from './ChatDropArea';
import { ChatThread } from './ChatThread';
import type { ReferenceSearch, ReferenceSource } from './chat-source';
import { emptyDraft, useChatDrafts, type ChatReference } from './drafts';
import { releaseChatMedia } from './media';
import { sidechatDraftKey, useSidechats } from './sidechat-store';
import { canSendInput, shouldRestoreDraft } from './use-chat';
import { referencePayload } from './reference-tokens';
import { errorMessage } from '../../../core/protocol/contract';

export function SidechatPanel({
  parentId,
  referenceOptions,
  searchReferences,
  flushReference,
  onOpenSource,
}: {
  parentId: string;
  referenceOptions: ChatReference[];
  searchReferences?: ReferenceSearch;
  flushReference?: ReferenceSource['flushReference'];
  onOpenSource?: (key: string) => void;
}) {
  const { navigate } = useChatTabSource();
  const view = useSidechats((state) => state.views[parentId]);
  const collapsed = useSidechats((state) => state.collapsed[parentId] ?? false);
  const parent = useSessions((state) => state.chats[parentId] ?? null);
  const key = sidechatDraftKey(parentId);
  const draft = useChatDrafts((state) => state.drafts[key] ?? emptyDraft);
  const [attachments, setAttachments] = useState<ChatMediaView[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entered = useSidechats((state) => state.entered[parentId] ?? false);

  const releaseAttachments = useEffectEvent(() =>
    releaseChatMedia(attachments.map((item) => item.id)),
  );
  useEffect(() => () => releaseAttachments(), []);

  // ChatThread 只认会话快照：借主会话的项目与 cwd，sessionId 留空（旁问没有改动记录与分支）。
  const thread: WorkspaceChat | null =
    view && parent
      ? {
          ...parent,
          sessionId: null,
          messages: view.messages,
          running: view.running,
          activeTool: view.activeTool,
          compacting: false,
        }
      : null;
  if (!view || !parent || !thread) return null;
  const busy = pending || view.running;

  const send = async (references: ChatReference[]) => {
    const sentDraft = useChatDrafts.getState().drafts[key] ?? emptyDraft;
    const { prompt, images = [], comments = [] } = sentDraft;
    if (
      !window.dela ||
      busy ||
      !canSendInput(prompt, false, attachments.length + images.length, comments.length)
    )
      return;
    const payload = referencePayload(references);
    try {
      for (const path of payload.context)
        if (!path.startsWith('source:')) await flushReference?.(path);
    } catch (e) {
      setError(errorMessage(e));
      return;
    }
    const sent = attachments;
    setPending(true);
    setError(null);
    useChatDrafts.getState().clear(key);
    setAttachments([]);
    try {
      useSidechats.getState().put(
        await agentClient['ask-sidechat']({
          parentId,
          text: prompt,
          images,
          attachments: sent.map((item) => item.id),
          ...payload,
          comments,
        }),
      );
    } catch (e) {
      setError(errorMessage(e));
      // 旁问还没上屏就失败（附件读取、模型不可用）：恢复输入，免得重打。
      const fresh = useSidechats.getState().views[parentId];
      if (shouldRestoreDraft(fresh ?? null, prompt, images)) {
        useChatDrafts.getState().update(key, sentDraft);
        setAttachments(sent);
      }
    }
    setPending(false);
  };

  const close = () => {
    useChatDrafts.getState().clear(key);
    void agentClient['close-sidechat']({ parentId }).catch(() => {});
    useSidechats.getState().forget(parentId);
  };

  const keep = () => {
    void agentClient['keep-sidechat']({ parentId })
      .then((chat) => {
        useChatDrafts.getState().clear(key);
        useSidechats.getState().forget(parentId);
        useSessions.getState().putChat(chat.sessionId!, chat);
        navigate({ page: 'chat', projectId: chat.projectId, sessionId: chat.sessionId! });
      })
      .catch((e) =>
        showToast({ variant: 'error', title: '保留旁问失败', description: errorMessage(e) }),
      );
  };

  const title = (
    <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink-2">
      <MessageCircleQuestion className="size-3.5 shrink-0" />
      <span className="truncate">旁问 · 关闭后不保留</span>
      {view.running && <StatusDot pulse tone="success" />}
    </span>
  );

  return (
    <FloatWindow
      label="旁问"
      title={title}
      action={
        <Tooltip content="保留为新会话">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="保留为新会话"
            disabled={busy || view.messages.length === 0}
            onClick={keep}
          >
            <SquareArrowOutUpRight />
          </Button>
        </Tooltip>
      }
      collapsed={collapsed}
      onCollapsedChange={(value) => useSidechats.getState().setCollapsed(parentId, value)}
      onClose={close}
      closeTitle="关闭（内容不保留）"
      entered={entered}
      onEntered={() => useSidechats.getState().markEntered(parentId)}
    >
      <ChatDropArea projectId={parent.projectId}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {view.messages.length > 0 ? (
            <ChatThread chat={thread} draftKey={key} onOpenSource={onOpenSource} />
          ) : (
            <EmptyState className="flex-1" icon={MessageCircleDashed} title="随口一问，不扰主线" />
          )}
        </div>
        <div className="shrink-0 p-2">
          <ChatComposer
            attachments={attachments}
            busy={busy}
            comments={draft.comments ?? []}
            configured={parent.configured}
            effort={parent.effort}
            effortLevels={parent.effortLevels}
            model={parent.model}
            modelUnavailable={parent.modelUnavailable}
            notice={error}
            draftKey={key}
            sessionId={parentId}
            images={draft.images ?? []}
            onAddAttachmentView={(staged) =>
              setAttachments((current) =>
                current.some((item) => item.id === staged.id) ? current : [...current, staged],
              )
            }
            onChange={(prompt, references) =>
              useChatDrafts
                .getState()
                .update(key, { prompt, ...(references ? { references } : {}) })
            }
            onCommentsChange={(comments) => useChatDrafts.getState().update(key, { comments })}
            onDismissNotice={() => setError(null)}
            onEffortSelect={() => {}}
            onModelSelect={() => {}}
            onRemoveAttachment={(id) => {
              setAttachments((current) => current.filter((item) => item.id !== id));
              releaseChatMedia([id]);
            }}
            onSend={(references) => void send(references)}
            onStop={() => void agentClient['cancel-sidechat']({ parentId }).catch(() => {})}
            providerId={parent.providerId}
            referenceOptions={referenceOptions}
            searchReferences={searchReferences}
            sidechat
            value={draft.prompt}
          />
        </div>
      </ChatDropArea>
    </FloatWindow>
  );
}
