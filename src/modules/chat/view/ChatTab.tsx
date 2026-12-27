import { useActionState, useId, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, GitCompare, MessageCircleQuestion, SquarePen } from 'lucide-react';
import {
  SESSION_TITLE_LIMIT,
  type ChatComment,
  type ChatSessionSummary,
  type WorkspaceChat,
} from '../../../core/protocol/agent';
import { chatClient } from './client';
import { Button } from '../../../ui/button';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../../ui/dialog';
import { ErrorText } from '../../../ui/error-text';
import { Field } from '../../../ui/field';
import { Input } from '../../../ui/input';
import { cn } from '../../../ui/lib/cn';
import { PanelHeader } from '../../../ui/panel-header';
import { SubagentBanner, type SubagentStatus } from '../../../ui/agent/subagent-banner';
import { ChatComposer } from './ChatComposer';
import { ChatDropArea } from './ChatDropArea';
import { composerContext } from './composer-context';
import { ChatThread } from './ChatThread';
import {
  NoReferenceEntries,
  useChatTabSource,
  type ReferenceEntry,
  type ReferenceSource,
} from './chat-source';
import { useChat, useChatDraft, type ChatReference } from './use-chat';
import { sessionReferences } from './reference-tokens';
import { poolKey, useRenameSession, useSessions } from './sessions';
import { useWorkspaceStore } from '../../workspace/view';
import { showToast } from '../../../ui/toast';
import { reviewTabId } from './review/tab-id';
import { SidechatPanel } from './SidechatPanel';
import { openSidechat, useSidechats } from './sidechat-store';
import { errorMessage } from '../../../core/protocol/contract';
import type { TabId } from '../../../core/protocol/workbench';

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
      return { name, message: errorMessage(cause) };
    }
  }, null);
  const error = tooLong
    ? `会话名称最多 ${SESSION_TITLE_LIMIT} 个字符`
    : failure?.name === name && failure.message;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent size="sm" aria-describedby={undefined} onCloseAutoFocus={restoreFocus}>
        <DialogTitle>重命名会话</DialogTitle>
        <form action={save} className="mt-4">
          <Field label="会话名称">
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

function parseChatTabId(tabId: string): string | null {
  if (!tabId.startsWith('chat:')) return null;
  const sessionId = tabId.slice('chat:'.length);
  return sessionId || null;
}

function subagentStatus(chat: WorkspaceChat): SubagentStatus {
  if (chat.running) return 'running';
  const last = chat.messages.at(-1);
  return last?.interrupted ? 'failed' : last?.stopped ? 'stopped' : 'completed';
}

export function ChatTab({ tabId }: { tabId: TabId }) {
  const sessionId = parseChatTabId(tabId);
  const source = useChatTabSource();
  const projectId = useSessions((state) =>
    sessionId ? (state.chats[sessionId]?.projectId ?? null) : null,
  );
  const referenceSource = source.referenceSource;

  if (sessionId === null) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6 text-center text-sm text-ink-3">
        无效的会话标签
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
  files,
  searchReferences,
  sessionId,
  hero = false,
  sticky = false,
}: {
  /** 会话快照；IPC 返回前为 null，模型信息按空值降级。 */
  chat: WorkspaceChat | null;
  chatState: ReturnType<typeof useChat>;
  error: string | null;
  files: ReferenceEntry[];
  searchReferences?: (query: string) => Promise<ReferenceEntry[]>;
  sessionId: string;
  hero?: boolean;
  sticky?: boolean;
}) {
  const { prompt, images = [], comments = noComments } = useChatDraft(sessionId);
  const referenceOptions = useReferenceOptions(files, chat);
  const projectId = chat?.projectId ?? null;
  const project = useWorkspaceStore(
    (state) => state.workspace.entries.find((entry) => entry.id === projectId) ?? null,
  );
  const context = composerContext(chat, project, chatState.busy);
  const composer = (
    <ChatComposer
      hero={hero}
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
      draftKey={sessionId}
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
      tasks={chat?.tasks}
      onStopTask={chatState.stopTask}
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
  return (
    <div className={cn('mx-auto w-full shrink-0 p-3', hero ? 'max-w-3xl' : 'max-w-chat')}>
      {composer}
    </div>
  );
}

const noReferences: ChatReference[] = [];
const noSessions: ChatSessionSummary[] = [];
const noComments: ChatComment[] = [];
/** @ 候选：会话快照就位前（projectId/cwd 未知）不列候选，避免列出别的项目的文件。 */
/** @ 文件候选来自容器注入；# 会话候选是同池的其他会话（各池列表启动时已载入镜像）。 */
function useReferenceOptions(files: ReferenceEntry[], chat: WorkspaceChat | null) {
  const projectId = chat?.projectId ?? null;
  const sessions = useSessions((state) => state.lists[poolKey(projectId)]);
  const sessionId = chat?.sessionId ?? null;
  const ready = chat !== null;
  return ready ? [...files, ...sessionReferences(sessions ?? noSessions, sessionId)] : noReferences;
}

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
  const [exporting, setExporting] = useState(false);
  const sidechatOpen = useSidechats((state) => Boolean(state.views[active]));
  const sidechatFromQuote = (quote: string) => void openSidechat(active, { quote });
  // 入口只探测仓库，打开面板后才读取改动列表。
  const { data: reviewReady = false } = useQuery({
    queryKey: ['chat-uncommitted-availability', active, projectId],
    enabled: projectId !== null && Boolean(window.dela),
    staleTime: Infinity,
    gcTime: 0,
    queryFn: () =>
      chatClient
        .uncommittedAvailability(active)
        .then((value) => value.available)
        .catch(() => false),
  });

  // busy 涵盖「已发送但推送未到」的瞬间：点击发送立即进入会话态。
  // 不用 Boolean() 包裹，保留 TS 对 conversation 真值与 chat 非空的别名收窄。
  // 子 Agent 的会话只读：没有输入框，不能编辑重发、分支或旁问。
  const subagent = chat?.subagent;
  const conversation = chat && (busy || chat.messages.length > 0 || chat.running || subagent);

  const saveConversation = async () => {
    if (!window.dela) return;
    setExporting(true);
    try {
      const { saved } = await chatClient.export(active);
      if (saved) showToast({ variant: 'success', title: '会话已导出' });
    } catch (error) {
      showToast({ variant: 'error', title: '会话导出失败', description: errorMessage(error) });
    }
    setExporting(false);
  };

  const ReferenceEntries = referenceSource?.Entries ?? NoReferenceEntries;
  const withReferences = (
    render: (
      files: ReferenceEntry[],
      search?: (query: string) => Promise<ReferenceEntry[]>,
    ) => ReactNode,
  ) => (
    <ReferenceEntries projectId={chat?.projectId ?? null} cwd={chat?.cwd ?? null}>
      {render}
    </ReferenceEntries>
  );
  const composer = (hero: boolean) =>
    withReferences((files, searchReferences) => (
      <ChatComposerArea
        chat={chat}
        chatState={chatState}
        error={chatState.error}
        files={files}
        searchReferences={searchReferences}
        sessionId={active}
        hero={hero}
      />
    ));

  const hasRightActions =
    (conversation && !sidechatOpen && !subagent) || Boolean(chat && chat.messages.length > 0);

  return (
    <ChatDropArea
      aria-label="对话"
      className="@container"
      projectId={projectId}
      disabled={!chat || !!subagent}
    >
      <PanelHeader size="sm">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="新对话"
            onClick={startNewChat}
            title="新对话"
          >
            <SquarePen />
          </Button>
          {reviewReady && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="工作区改动"
              onClick={() =>
                workbench.open(reviewTabId({ kind: 'uncommitted', sessionId: active }), {
                  aside: true,
                })
              }
              title="查看工作区未提交的改动"
            >
              <GitCompare />
            </Button>
          )}
        </div>
        <div className="flex-1" />
        {hasRightActions && (
          <div className="flex items-center gap-1">
            {conversation && !sidechatOpen && !subagent && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="旁问"
                onClick={() => void openSidechat(active)}
                title="旁问：带着当前对话顺便问一句（/btw）"
              >
                <MessageCircleQuestion />
              </Button>
            )}
            {chat && chat.messages.length > 0 && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="导出会话"
                disabled={busy || chat.running || chat.compacting || exporting}
                onClick={() => void saveConversation()}
                title="导出会话 ZIP"
              >
                <Download />
              </Button>
            )}
          </div>
        )}
      </PanelHeader>
      {subagent && (
        <SubagentBanner
          backLabel="父会话"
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
      {conversation ? (
        <ChatThread
          chat={chat}
          footer={
            conversation && !subagent
              ? withReferences((files, searchReferences) => (
                  <ChatComposerArea
                    sticky
                    chat={chat}
                    chatState={chatState}
                    error={chatState.error}
                    files={files}
                    searchReferences={searchReferences}
                    sessionId={active}
                  />
                ))
              : undefined
          }
          onEditLast={subagent ? undefined : editLast}
          onFork={subagent ? undefined : fork}
          onSidechat={subagent ? undefined : sidechatFromQuote}
          onOpenSource={onOpenSource}
          onSaveNote={onSaveNote}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-10 pt-10">
          <div className="my-auto">
            <h1 className="mb-6 text-center text-3xl font-semibold tracking-tight @max-[400px]:text-2xl">
              现在想聊些什么？
            </h1>
            {composer(true)}
          </div>
        </div>
      )}
      {sidechatOpen &&
        withReferences((files, searchReferences) => (
          <SidechatPanel
            onOpenSource={onOpenSource}
            parentId={active}
            files={files}
            searchReferences={searchReferences}
            flushReference={referenceSource?.flushReference}
          />
        ))}
    </ChatDropArea>
  );
}
