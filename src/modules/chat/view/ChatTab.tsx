import { useActionState, useId, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpLeft, Download, GitCompare, MessageSquareDot, SquarePen } from 'lucide-react';
import {
  SESSION_TITLE_LIMIT,
  type ChatComment,
  type ChatSessionSummary,
  type WorkspaceChat,
} from '../../../core/protocol/agent';
import { chatClient } from './client';
import { ErrorCard } from '../../../ui/agent/error-card';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../../ui/dialog';
import { EmptyState } from '../../../ui/empty-state';
import { ErrorText } from '../../../ui/error-text';
import { Field } from '../../../ui/field';
import { Input } from '../../../ui/input';
import { PanelHeader } from '../../../ui/panel-header';
import { Skeleton } from '../../../ui/skeleton';
import { SubagentBanner, type SubagentStatus } from '../../../ui/agent/subagent-banner';
import { ChatComposer } from './ChatComposer';
import { ChatDropArea } from './ChatDropArea';
import { composerContext } from './composer-context';
import { ChatThread } from './ChatThread';
import {
  NoReferenceEntries,
  useChatTabSource,
  type ReferenceSearch,
  type ReferenceSource,
} from './chat-source';
import { useChat, useChatDraft, type ChatReference } from './use-chat';
import { sessionReferences } from './reference-tokens';
import { openSidechat, poolKey, useRenameSession, useSessions } from './sessions';
import { useWorkspaceStore } from '../../workspace/view';
import { showToast } from '../../../ui/toast';
import { reviewTabId } from './review/tab-id';
import { SessionOverview } from './SessionOverview';
import { friendlyError } from '../../../ui/lib/friendly-error';
import { parseChatTabId, type TabId } from '../../../core/protocol/workbench';

export function RenameSessionDialog({
  sessionId,
  title,
  onClose,
  restoreFocus,
}: {
  sessionId: string;
  title: string;
  onClose: () => void;
  restoreFocus: () => void;
}) {
  const errorId = useId();
  const renameSession = useRenameSession();
  const [value, setValue] = useState(title);
  const name = value.trim();
  const tooLong = Array.from(name).length > SESSION_TITLE_LIMIT;
  const canSave = Boolean(name) && name !== title && !tooLong;
  const [failure, save, saving] = useActionState(async () => {
    if (!canSave) return null;
    try {
      await renameSession(sessionId, name);
      onClose();
      return null;
    } catch (cause) {
      return { name, message: friendlyError(cause) };
    }
  }, null);
  const error = tooLong
    ? `对话名称最多 ${SESSION_TITLE_LIMIT} 个字符`
    : failure?.name === name && failure.message;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent size="sm" aria-describedby={undefined} onCloseAutoFocus={restoreFocus}>
        <DialogTitle>重命名对话</DialogTitle>
        <form action={save} className="mt-4">
          <Field label="对话名称">
            <Input
              aria-describedby={error ? errorId : undefined}
              aria-invalid={Boolean(error)}
              autoComplete="off"
              value={value}
              readOnly={saving}
              onChange={(event) => setValue(event.target.value)}
            />
          </Field>
          {error && (
            <ErrorText className="mt-2" id={errorId}>
              {error}
            </ErrorText>
          )}
          <DialogFooter>
            <Button variant="ghost" disabled={saving} onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={saving || !canSave}>
              {saving ? '保存中…' : '确定'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function subagentStatus(chat: WorkspaceChat): SubagentStatus {
  if (chat.running) return 'running';
  const last = chat.messages.at(-1);
  return last?.interrupted ? 'failed' : last?.stopped ? 'stopped' : 'completed';
}

export function ChatTab({ tabId }: { tabId: TabId }) {
  const sessionId = parseChatTabId(tabId)?.sessionId ?? null;
  const source = useChatTabSource();
  const projectId = useSessions((state) =>
    sessionId ? (state.chats[sessionId]?.projectId ?? null) : null,
  );
  const referenceSource = source.referenceSource;

  if (sessionId === null) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6 text-center text-sm text-ink-3">
        无效的对话标签
      </div>
    );
  }
  return (
    <ChatSessionView
      key={sessionId}
      active={sessionId}
      onSaveNote={source.onSaveNote}
      projectId={projectId}
      referenceSource={referenceSource}
    />
  );
}

/** 输入草稿只在本层订阅：打字每键只重渲本层与 ChatComposer，不带动整棵消息树。 */
function ChatComposerArea({
  chat,
  chatState,
  error,
  referenceOptions,
  searchReferences,
  sessionId,
  hero = false,
  sticky = false,
}: {
  /** 会话快照；IPC 返回前为 null，模型信息按空值降级。 */
  chat: WorkspaceChat | null;
  chatState: ReturnType<typeof useChat>;
  error: string | null;
  referenceOptions: ChatReference[];
  searchReferences?: ReferenceSearch;
  sessionId: string;
  hero?: boolean;
  sticky?: boolean;
}) {
  const { prompt, images = [], comments = noComments } = useChatDraft(sessionId);
  const projectId = chat?.projectId ?? null;
  const project = useWorkspaceStore(
    (state) => state.workspace.entries.find((entry) => entry.id === projectId) ?? null,
  );
  const context = chat?.sidechat ? null : composerContext(chat, project, chatState.busy);
  const composer = (
    <ChatComposer
      hero={hero}
      sidechat={!!chat?.sidechat}
      attachments={chatState.attachments}
      comments={comments}
      onCommentsChange={chatState.setComments}
      busy={chatState.busy}
      configured={Boolean(chat?.configured)}
      context={context}
      effort={chat?.effort ?? null}
      effortLevels={chat?.effortLevels ?? []}
      model={chat?.model ?? ''}
      modelUnavailable={chat?.modelUnavailable ?? false}
      providerId={chat?.providerId ?? null}
      sessionId={sessionId}
      images={images}
      onAddAttachmentView={chatState.addAttachmentView}
      onChange={chatState.setPrompt}
      onEffortSelect={chatState.selectEffort}
      onModelSelect={chatState.selectModel}
      onRemoveAttachment={chatState.removeAttachment}
      contextUsage={chat?.contextUsage ?? null}
      onSend={(references) => void chatState.send(references)}
      onStop={chatState.stop}
      queued={chat?.queued}
      onWithdrawQueued={chatState.withdrawQueued}
      referenceOptions={referenceOptions}
      searchReferences={searchReferences}
      notice={error}
      onDismissNotice={chatState.clearError}
      value={prompt}
    />
  );
  if (sticky)
    return (
      <div className="chat-composer-footer pointer-events-none sticky bottom-0 z-10 w-full bg-gradient-to-t from-surface from-65% via-surface/90 to-transparent px-3 pt-5 pb-3">
        <div className="pointer-events-auto">{composer}</div>
      </div>
    );
  return <div className="mx-auto w-full max-w-chat shrink-0 p-3">{composer}</div>;
}

const noReferences: ChatReference[] = [];
const noSessions: ChatSessionSummary[] = [];
const noComments: ChatComment[] = [];

function ChatSessionView({
  active,
  projectId,
  referenceSource,
  onSaveNote,
}: {
  active: string;
  projectId: string | null;
  referenceSource?: ReferenceSource;
  onSaveNote?: (text: string) => void;
}) {
  const { navigate, workbench } = useChatTabSource();
  const onOpenSource = (key: string) => workbench.openDocument(key);
  const startNewChat = () => navigate({ page: 'chat', projectId });
  const openSession = (id: string) => navigate({ page: 'chat', projectId, sessionId: id });
  const chatState = useChat(active, referenceSource, startNewChat);
  const { chat, busy, editLast, fork } = chatState;
  const sessions = useSessions((state) => state.lists[poolKey(projectId)] ?? noSessions);
  const otherSessions = sessionReferences(sessions, active);
  const [exporting, setExporting] = useState(false);
  const sidechat = chat?.sidechat;
  const sidechatFromQuote = (quote: string) => void openSidechat(navigate, active, { quote });
  // 入口只探测仓库，打开面板后才读取改动列表。
  const { data: reviewReady = false } = useQuery({
    queryKey: ['chat-uncommitted-availability', active, projectId],
    enabled: !sidechat && projectId !== null && Boolean(window.dela),
    staleTime: Infinity,
    gcTime: 0,
    queryFn: () =>
      chatClient
        .uncommittedAvailability(active)
        .then((value) => value.available)
        .catch(() => false),
  });

  // busy 涵盖点击发送至推送到达之间的时间。子 Agent 只读，旁问独立收发。
  const subagent = chat?.subagent;
  const conversation = chat && (busy || chat.messages.length > 0 || chat.running || subagent);

  const saveConversation = async () => {
    if (!window.dela) return;
    setExporting(true);
    try {
      const { saved } = await chatClient.export(active);
      if (saved) showToast({ variant: 'success', title: '对话已导出' });
    } catch (error) {
      showToast({ variant: 'error', title: '导出对话失败', description: friendlyError(error) });
    }
    setExporting(false);
  };

  const ReferenceEntries = referenceSource?.Entries ?? NoReferenceEntries;
  const withReferences = (
    render: (options: ChatReference[], search?: ReferenceSearch) => ReactNode,
  ) => (
    <ReferenceEntries projectId={chat?.projectId ?? null} cwd={chat?.cwd ?? null}>
      {(files, search) => render(chat ? [...files, ...otherSessions] : noReferences, search)}
    </ReferenceEntries>
  );
  const composer = (hero: boolean) =>
    withReferences((options, searchReferences) => (
      <ChatComposerArea
        chat={chat}
        chatState={chatState}
        error={chatState.error}
        referenceOptions={options}
        searchReferences={searchReferences}
        sessionId={active}
        hero={hero}
      />
    ));

  return (
    <ChatDropArea
      aria-label={sidechat ? '旁问' : '对话'}
      className="@container"
      projectId={projectId}
      disabled={!chat || !!subagent}
    >
      <PanelHeader size="sm" className="@container">
        <div className="flex min-w-0 items-center gap-1">
          {sidechat ? (
            <Tooltip content="返回主对话">
              <Button
                variant="ghost"
                size="sm"
                aria-label="返回主对话"
                className="min-w-0 shrink"
                onClick={() => openSession(sidechat.parentId)}
              >
                <ArrowUpLeft />
                <span className="truncate">主对话</span>
              </Button>
            </Tooltip>
          ) : (
            <Tooltip content="新对话">
              <Button variant="ghost" size="icon-sm" aria-label="新对话" onClick={startNewChat}>
                <SquarePen />
              </Button>
            </Tooltip>
          )}
          {reviewReady && (
            <Tooltip content="查看工作区未提交的改动">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="工作区改动"
                onClick={() =>
                  workbench.open(reviewTabId({ kind: 'uncommitted', sessionId: active }), {
                    aside: true,
                  })
                }
              >
                <GitCompare />
              </Button>
            </Tooltip>
          )}
        </div>
        <div className="flex-1" />
        {chat && (
          <div className="flex items-center gap-1">
            {chat.messages.length > 0 && (
              <Tooltip content="导出对话 ZIP">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="导出对话"
                  disabled={busy || chat.running || chat.compacting || exporting}
                  onClick={() => void saveConversation()}
                >
                  <Download />
                </Button>
              </Tooltip>
            )}
            {!subagent && !sidechat && (
              <SessionOverview sessionId={active} chat={chat} onStopTask={chatState.stopTask} />
            )}
          </div>
        )}
      </PanelHeader>
      {subagent && (
        <SubagentBanner
          backLabel="主对话"
          className="mx-auto w-full max-w-chat shrink-0 px-4 py-2"
          onBack={() => openSession(subagent.parentId)}
          onStop={chatState.stop}
          status={subagentStatus(chat)}
          title={subagent.description}
        />
      )}
      {/* chat 在 IPC 返回前为 null，需等它就位再判定，否则已配置用户每次进会话都闪现 Key 表单。 */}
      {chat && !chat.configured && (
        <div className="flex items-center gap-2 px-3 text-xs text-ink-3">
          <span>配置模型服务后即可开始对话</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => navigate({ page: 'settings', section: 'providers' })}
          >
            配置模型
          </Button>
        </div>
      )}
      {!chat && chatState.loadError ? (
        <div className="mx-auto flex w-full max-w-chat flex-1 items-center px-4">
          <ErrorCard className="w-full" reason={chatState.loadError} onRetry={chatState.refresh} />
        </div>
      ) : !chat ? (
        <div
          aria-label="正在加载对话"
          className="mx-auto flex w-full max-w-chat flex-1 flex-col justify-center gap-4 px-4"
          role="status"
        >
          <Skeleton className="h-7 w-48 self-center" />
          <Skeleton className="h-24 w-full rounded-card" />
        </div>
      ) : conversation ? (
        <ChatThread
          chat={chat}
          footer={
            conversation && !subagent
              ? withReferences((options, searchReferences) => (
                  <ChatComposerArea
                    sticky
                    chat={chat}
                    chatState={chatState}
                    error={chatState.error}
                    referenceOptions={options}
                    searchReferences={searchReferences}
                    sessionId={active}
                  />
                ))
              : undefined
          }
          onEditLast={subagent ? undefined : editLast}
          onFork={subagent || sidechat ? undefined : fork}
          onSidechat={subagent || sidechat ? undefined : sidechatFromQuote}
          onOpenSource={onOpenSource}
          onSaveNote={onSaveNote}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-10 pt-10">
          <div className="my-auto">
            {sidechat ? (
              <EmptyState
                className="px-3 pt-0 pb-4"
                icon={MessageSquareDot}
                title="旁问"
                description="可以多次选中主对话里的文字，一起提问。"
              />
            ) : (
              <h1 className="mb-6 text-center text-3xl font-semibold tracking-tight @max-[400px]:text-2xl">
                现在想聊些什么？
              </h1>
            )}
            {composer(!sidechat)}
          </div>
        </div>
      )}
    </ChatDropArea>
  );
}
