import { parseRemoteSession } from '@dela-agent/platform/protocol/agent';
import { useRuns } from './runs';
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, GitCompare, MessageCircleQuestion, SquarePen } from 'lucide-react';
import type {
  ChatComment,
  ChatSessionSummary,
  WorkspaceChat,
} from '@dela-agent/platform/protocol/agent';
import { chatClient } from './client';
import { Button } from '@kynthos/ui/Button';
import { cn } from '@dela-internal/components/lib/cn';
import { PanelHeader } from '@kynthos/ui/PanelHeader';
import { SubagentBanner, type SubagentStatus } from '../../../ui/agent/subagent-banner';
import { ChatComposer } from './ChatComposer';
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
import { poolKey, useSessions } from './sessions';
import { workspaceClient, useWorkspaceStore } from '../../workspace/view';
import { showToast } from '@dela-internal/components/toaster';
import { reviewTabId } from './review/tab-id';
import { SidechatPanel } from './SidechatPanel';
import { openSidechat, useSidechats } from './sidechat-store';
import { errorMessage } from '@dela-agent/platform/contract';
import type { TabId } from '@dela-agent/workbench/layout';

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
  const remote = parseRemoteSession(sessionId);
  const connectionId = useSessions(
    (state) => remote && state.remote[remote.projectId]?.connectionId,
  );
  const last = useRuns((state) => sessionId && state.bySession[sessionId]?.status);
  const connect = () => remote && useSessions.setState({ prompt: { projectId: remote.projectId } });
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
  if (remote && !connectionId)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <h2 className="text-sm font-medium">远程会话已断开</h2>
        <p className="max-w-sm text-sm text-ink-3">
          {last === 'waiting_input'
            ? '上次查看时有命令等待确认。'
            : last === 'running' || last === 'pending'
              ? '上次查看时任务仍在运行。断开连接不会停止服务器上的任务。'
              : '会话保存在服务器上。'}
          重新连接后可查看最新进度和消息。
        </p>
        <Button size="sm" onClick={connect}>
          重新连接
        </Button>
      </div>
    );
  return (
    <ChatSessionView
      key={sessionId + (connectionId ?? '')}
      active={sessionId}
      onSaveNote={remote ? undefined : source.onSaveNote}
      projectId={remote?.projectId ?? projectId}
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
      <div className="pointer-events-none sticky bottom-0 z-10 w-full bg-gradient-to-t from-surface from-65% via-surface/90 to-transparent px-3 pt-5 pb-3">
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
  const remote = parseRemoteSession(active);
  const chatState = useChat(active, referenceSource, startNewChat);
  const { chat, busy, editLast, fork } = chatState;
  const approval = chat?.remote?.approval;
  const decide = async (allow: boolean) => {
    if (!remote || !approval || !chat?.runId) return;
    try {
      await workspaceClient.remoteCommand({
        ...remote,
        runId: chat.runId,
        approvalId: approval.id,
        allow,
      });
    } catch (error) {
      showToast({
        variant: 'error',
        title: '服务器尚未确认选择',
        description: errorMessage(error),
      });
    }
  };
  const [exporting, setExporting] = useState(false);
  const sidechatOpen = useSidechats((state) => Boolean(state.views[active]));
  const sidechatFromQuote = (quote: string) => void openSidechat(active, { quote });
  // 入口只探测仓库，打开面板后才读取改动列表。
  const { data: reviewReady = false } = useQuery({
    queryKey: ['chat-uncommitted-availability', active, projectId],
    enabled: !remote && projectId !== null && Boolean(window.dela),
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
    <div
      aria-label="对话"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-surface @container"
    >
      <PanelHeader className="h-9 px-1.5">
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
        {remote && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => useSessions.setState({ prompt: { projectId: remote.projectId } })}
          >
            {approval ? '命令待确认' : busy ? '远程执行中' : '远程已连接'}
          </Button>
        )}
        {!remote && hasRightActions && (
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
      {approval && (
        <section className="mx-auto w-full max-w-chat space-y-2 border-b border-line p-3 text-sm">
          <p>服务器正在等待确认。以下命令会使用你的 SSH 账号执行。</p>
          <pre
            dir="ltr"
            className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-control bg-hover p-2 text-xs"
          >
            {approval.command}
          </pre>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={() => void decide(false)}>
              拒绝
            </Button>
            <Button size="sm" onClick={() => void decide(true)}>
              允许这一次
            </Button>
          </div>
        </section>
      )}
      {subagent && (
        <SubagentBanner
          backLabel="父会话"
          className="mx-auto w-full max-w-chat shrink-0 px-4 pb-1"
          onBack={() => openSession(subagent.parentId)}
          onStop={chatState.stop}
          status={subagentStatus(chat)}
          title={subagent.description}
        />
      )}
      {/* chat 在 IPC 返回前为 null，需等它就位再判定，否则已配置用户每次进会话都闪现 Key 表单。 */}
      {chat?.remote?.receipt?.status === 'interrupted' && (
        <p className="px-3 py-2 text-sm text-warning">
          服务器进程中断，部分操作可能已经生效。请核对文件后再决定是否重新发送。
        </p>
      )}
      {remote && chat && !chat.configured && (
        <p className="px-3 py-2 text-sm text-ink-2">请点击“远程已连接”查看服务器模型配置位置。</p>
      )}
      {!remote && chat && !chat.configured && (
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
          onSidechat={subagent || remote ? undefined : sidechatFromQuote}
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
    </div>
  );
}
