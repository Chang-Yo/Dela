import { ReferenceIcon } from './ReferenceIcon';
import { parseRemoteSession, remoteSessionKey } from '@dela-agent/platform/protocol/agent';
import { ModelOptions } from './ModelOptions';
import { useEffect, useId, useRef, useState } from 'react';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebounce } from 'use-debounce';
import {
  AtSign,
  Bot,
  ChevronDown,
  FileText,
  Globe,
  Paperclip,
  Sparkles,
  SquareTerminal,
} from 'lucide-react';
import { cn } from '@dela-internal/components/lib/cn';
import type { ComposerContext } from './composer-context';
import { ComposerContextBar } from './composer-context-bar';
import { MessageComments } from '../../../ui/agent/message-comments';
import { formatDuration } from './format-duration';
import { openSubagent } from './tool-views';
import { BackgroundTasks } from '../../../ui/agent/background-tasks';
import { ContextIndicator } from '../../../ui/agent/context-indicator';
import {
  PromptInput,
  PromptInputAttachments,
  PromptInputChip,
  PromptInputMenu,
  PromptInputMenuItem,
  PromptInputNotice,
  PromptInputOption,
  PromptInputOptionCheck,
  PromptInputOptionList,
  PromptInputSetup,
  PromptInputSubmit,
  PromptInputToolbar,
  PromptInputTrigger,
} from '../../../ui/agent/prompt-input';
import { QueuedMessages } from '../../../ui/agent/queued-messages';
import { Button } from '@kynthos/ui/Button';
import { Popover, PopoverContent, PopoverTrigger } from '@kynthos/ui/Popover';
import { useChatTabSource } from './chat-source';
import type {
  BackgroundTaskView,
  ChatComment,
  ChatImage,
  ChatMediaView,
  ContextUsageView,
} from '@dela-agent/platform/protocol/agent';
import type { LlmProviderView } from '@dela-agent/platform/protocol/llm';
import { SESSION_COMMANDS } from '@dela-agent/platform/protocol/agent';
import { CHAT_ATTACHMENT_MAX, CHAT_IMAGE_MAX } from '@dela-agent/platform/protocol/chat-input';
import type { ChatReference } from './use-chat';
import { ComposerEditor, type ComposerEditorHandle } from './ComposerEditor';
import { releaseChatMedia, stageAttachmentFile } from './media';
import { MessageImage } from './MessageImage';
import { useChatDrafts } from './drafts';
import { referenceContext, referenceText } from './reference-tokens';
import {
  agentClient,
  capabilitiesClient,
  chatClient,
  llmClient,
  onWebSearchChanged,
} from './client';
import { errorMessage } from '@dela-agent/platform/contract';

type MenuState = { kind: 'slash' | 'mention' | 'session'; query: string; start: number } | null;

/** 检测光标前的 /、@ 或 # 触发词；单独输入也打开候选（空查询）。「# 」是 Markdown 标题，不触发。 */
function detectMenu(text: string, caret: number): MenuState {
  const before = text.slice(0, caret);
  const slash = /(?:^|\s)\/([^\s]{0,30})$/.exec(before);
  if (slash) return { kind: 'slash', query: slash[1]!, start: caret - slash[1]!.length - 1 };
  const mention = /(?:^|\s)@([^\s@]{0,200})$/.exec(before);
  if (mention)
    return { kind: 'mention', query: mention[1]!, start: caret - mention[1]!.length - 1 };
  const session = /(?:^|\s)#([^\s#]{0,50})$/.exec(before);
  if (session)
    return { kind: 'session', query: session[1]!, start: caret - session[1]!.length - 1 };
  return null;
}

function formatSize(size: number): string {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

/** 本会话累计缓存命中率 = cacheRead / (输入 + cacheRead)。main 没给出缓存字段（提供商不上报
 *  缓存）或分母为 0 时显示 —：写成 0% 会把「没有数据」说成「一次都没命中」。 */
export function cacheHitRateText(usage: ContextUsageView): string {
  const { inputTokens, cachedTokens } = usage;
  if (inputTokens === undefined || cachedTokens === undefined) return '—';
  const total = inputTokens + cachedTokens;
  return total > 0 ? `${((cachedTokens / total) * 100).toFixed(1)}%` : '—';
}

const webSearchOptionsKey = ['capabilities', 'webSearchOptions'];
const noReferences: ChatReference[] = [];

export function ChatComposer({
  value,
  onChange,
  onSend,
  onStop,
  busy,
  configured,
  providerId = null,
  model,
  modelUnavailable = false,
  onModelSelect,
  effort,
  effortLevels,
  onEffortSelect,
  referenceOptions: suppliedReferences,
  searchReferences,
  attachments,
  comments,
  onCommentsChange,
  draftKey,
  images,
  onAddAttachmentView,
  onRemoveAttachment,
  contextUsage = null,
  notice = null,
  onDismissNotice,
  hero = false,
  context = null,
  sidechat = false,
  queued = [],
  onWithdrawQueued,
  tasks = [],
  onStopTask,
}: {
  /** 运行中插队、还没送达的消息；非空时显示在输入框上方，可整体撤回。 */
  queued?: string[];
  onWithdrawQueued?: () => void;
  tasks?: BackgroundTaskView[];
  onStopTask?: (taskId: string) => void;
  /** 旁问输入框：模型与思考强度沿用主会话、联网搜索是全局开关，这三个选择器都不显示。 */
  sidechat?: boolean;
  /** 新对话的项目浮岛数据；null = 不显示（已有历史或通用池没有项目）。 */
  context?: ComposerContext | null;
  notice?: string | null;
  onDismissNotice?: () => void;
  value: string;
  onChange: (value: string, references?: ChatReference[]) => void;
  onSend: (references: ChatReference[]) => void;
  onStop: () => void;
  busy: boolean;
  configured: boolean;
  providerId?: string | null;
  model: string;
  /** 会话的模型已停用或被移除：禁止发送，提示另选。 */
  modelUnavailable?: boolean;
  onModelSelect: (provider: Pick<LlmProviderView, 'id' | 'name' | 'models'>, model: string) => void;
  /** 当前推理强度档位；未配置时为 null，显示「默认」并提供设置入口。 */
  effort: string | null;
  effortLevels: string[];
  onEffortSelect: (level: string) => void;
  referenceOptions: ChatReference[];
  searchReferences?: (query: string) => Promise<ChatReference[]>;
  attachments: ChatMediaView[];
  comments: ChatComment[];
  onCommentsChange: (comments: ChatComment[]) => void;
  draftKey: string;
  images: ChatImage[];
  onAddAttachmentView: (view: ChatMediaView) => void;
  onRemoveAttachment: (id: string) => void;
  contextUsage?: ContextUsageView | null;
  hero?: boolean;
}) {
  const { navigate, suggestions } = useChatTabSource();
  const remote = parseRemoteSession(draftKey);
  const editorRef = useRef<ComposerEditorHandle | null>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [index, setIndex] = useState(0);
  // 菜单 id 逐实例唯一：同页可同时挂多个会话的 composer。
  const menuListId = `${useId()}-list`;
  const menuOptionId = (position: number) => `${menuListId}-option-${position}`;
  const [dragging, setDragging] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const query = searchReferences && menu?.kind === 'mention' ? menu.query : null;
  const [searchTerm] = useDebounce(query, 150);
  const remoteReferences = useQuery({
    queryKey: ['chat', 'referenceSearch', draftKey, query],
    queryFn:
      searchReferences && query !== null && query === searchTerm
        ? () => searchReferences(query)
        : skipToken,
    gcTime: 0,
  });
  const searchResults = remoteReferences.data ?? noReferences;
  const savedReferences = useChatDrafts(
    (state) => state.drafts[draftKey]?.references ?? noReferences,
  );
  const referenceOptions = [
    ...new Map(
      [...suppliedReferences, ...savedReferences, ...searchResults].map((ref) => [ref.key, ref]),
    ).values(),
  ];
  const send = () => onSend(referenceContext(value, referenceOptions));
  const customCommands = useQuery({
    queryKey: remote ? ['remote-commands', draftKey] : ['settings', 'commands'],
    queryFn: () => agentClient['list-commands'](remote ? { sessionId: draftKey } : {}),
    gcTime: remote ? 0 : undefined,
  }).data;
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const providerQuery = useQuery({
    queryKey: remote ? ['remote-models', draftKey] : ['llm', 'list'],
    queryFn: async () =>
      remote ? agentClient['list-models']({ sessionId: draftKey }) : llmClient.list(),
    gcTime: remote ? 0 : undefined,
    enabled: Boolean(window.dela) && modelPickerOpen,
  });
  const providers =
    providerQuery.data?.filter((view) => remote || ('enabled' in view && view.enabled)) ?? null;
  const providersFailed = providerQuery.isError;
  const [effortPickerOpen, setEffortPickerOpen] = useState(false);
  // 搜索服务选择器：选中态是持久数据，挂载即读（发送首轮会重挂 composer）；配置的增删改在设置弹窗。
  const [searchPickerOpen, setSearchPickerOpen] = useState(false);
  const searchQuery = useQuery({
    queryKey: webSearchOptionsKey,
    queryFn: () => capabilitiesClient.listWebSearchOptions(),
    enabled: !remote && Boolean(window.dela),
  });
  const searchEntries = searchQuery.data?.entries ?? null;
  const searchSelectedId = searchQuery.data?.selectedId ?? null;
  const searchFailed = searchQuery.isError;
  // 先取消在途读取：首次读取还没回来时，失效不会重读，旧响应会盖掉新配置。
  const refreshSearch = async () => {
    await queryClient.cancelQueries({ queryKey: webSearchOptionsKey });
    await queryClient.invalidateQueries({ queryKey: webSearchOptionsKey });
  };
  useEffect(() => onWebSearchChanged(() => void refreshSearch()), []);

  const slashItems =
    menu?.kind === 'slash'
      ? [
          ...(customCommands ?? []).map((command) => ({ ...command, hint: '自定义' })),
          // Dela 的会话命令：插入 `/name ` 留给参数，发送时由 use-chat 拦下执行。
          // 旁问里没有会话命令：发出去就是普通提问。
          ...(sidechat ? [] : SESSION_COMMANDS)
            .filter((item) => !remote || item.name !== 'btw')
            .map((command) => ({
              name: command.name,
              prompt: `/${command.name} `,
              hint: ['argumentHint' in command ? command.argumentHint : '', command.description]
                .filter(Boolean)
                .join(' · '),
            })),
        ].filter((command) => command.name.includes(menu.query))
      : [];
  const mentionItems =
    menu && menu.kind !== 'slash'
      ? (menu.kind === 'mention' && searchReferences ? searchResults : referenceOptions)
          .filter(
            (option) =>
              Boolean(option.session) === (menu.kind === 'session') &&
              option.title.toLowerCase().includes(menu.query.toLowerCase()),
          )
          .slice(0, 8)
      : [];
  const items: (typeof slashItems)[number][] | ChatReference[] =
    menu?.kind === 'slash' ? slashItems : mentionItems;
  const menuOpen = menu !== null && (items.length > 0 || query !== null);

  const handleCaret = (text: string, caret: number) => {
    if (fileError) setFileError(null);
    const next = detectMenu(text, caret);
    const kindChanged = next?.kind !== menu?.kind;
    const queryChanged = next?.query !== menu?.query;
    if (kindChanged || queryChanged) setIndex(0);
    setMenu(next);
  };

  const handleSelect = (position: number) => {
    if (!menu) return;
    const caret = editorRef.current?.selectionStart() ?? value.length;
    if (menu.kind === 'slash') {
      const command = slashItems[position];
      if (!command) return;
      editorRef.current?.replaceRange(menu.start, caret, command.prompt);
    } else {
      const option = mentionItems[position];
      if (!option) return;
      editorRef.current?.replaceRange(menu.start, caret, referenceText(option) + ' ');
    }
    setMenu(null);
    setIndex(0);
  };

  const insertMention = () => {
    const caret = editorRef.current?.selectionStart() ?? value.length;
    editorRef.current?.insertAt(caret, '@');
  };

  const addViews = (views: ChatMediaView[]) => {
    const store = useChatDrafts.getState();
    let fileCount = attachments.length;
    for (const view of views) {
      if (view.kind === 'image') {
        const current = useChatDrafts.getState().drafts[draftKey]?.images ?? [];
        if (current.length >= CHAT_IMAGE_MAX) {
          releaseChatMedia([view.id]);
          setFileError(`图片最多 ${CHAT_IMAGE_MAX} 张`);
          continue;
        }
        if (view.previewUrl) queryClient.setQueryData(['chat', 'media', view.id], view.previewUrl);
        store.update(draftKey, { images: [...current, { id: view.id, name: view.name }] });
      } else if (fileCount < CHAT_ATTACHMENT_MAX) {
        onAddAttachmentView(view);
        fileCount++;
      } else {
        releaseChatMedia([view.id]);
        setFileError(`附件最多 ${CHAT_ATTACHMENT_MAX} 个`);
      }
    }
  };

  const addFiles = async (files: File[]) => {
    if (remote) {
      setFileError('远程会话请用 @ 引用项目中的文件');
      return;
    }
    setFileError(null);
    const staged: ChatMediaView[] = [];
    for (const file of files) {
      try {
        staged.push(await stageAttachmentFile(file));
      } catch (error) {
        setFileError(errorMessage(error));
      }
    }
    addViews(staged);
  };

  const pickFiles = async () => {
    setFileError(null);
    try {
      addViews(await chatClient.pickMedia());
    } catch (error) {
      setFileError(errorMessage(error));
    }
  };

  const menuApi = {
    onKey: (key: 'down' | 'up' | 'select' | 'close'): boolean => {
      if (!menuOpen) return false;
      if (key === 'close') {
        setMenu(null);
        setIndex(0);
        return true;
      }
      if (!items.length) return false;
      if (key === 'down') {
        setIndex((current) => (current + 1) % items.length);
        return true;
      }
      if (key === 'up') {
        setIndex((current) => (current - 1 + items.length) % items.length);
        return true;
      }
      handleSelect(index);
      return true;
    },
  };

  const canSend =
    value.trim().length > 0 || images.length > 0 || attachments.length > 0 || comments.length > 0;

  const sendable = configured && !modelUnavailable && canSend;
  // 主会话运行中输入框有内容就是插队发送；旁问不插队，运行中始终是停止。
  const stoppable = busy && (Boolean(remote) || sidechat || !canSend);

  const openSearchPicker = (open: boolean) => {
    setSearchPickerOpen(open);
    if (open) void refreshSearch();
  };

  const selectSearchEntry = async (id: string | null) => {
    if (!window.dela) return;
    try {
      await capabilitiesClient.selectWebSearchEntry(id);
      void refreshSearch();
      setSearchPickerOpen(false);
    } catch (cause) {
      setFileError(errorMessage(cause));
      setSearchPickerOpen(false);
    }
  };

  const selectedSearch = searchEntries?.find(({ id }) => id === searchSelectedId) ?? null;
  const showSuggestions =
    !remote &&
    hero &&
    context?.projectId === null &&
    suggestions &&
    (!value || suggestions.some(({ prompt }) => prompt === value));

  return (
    <div className="relative">
      {context && <ComposerContextBar context={context} />}
      {queued.length > 0 && (
        <QueuedMessages
          messages={queued.map((text) => text.trim() || '图片或附件')}
          onWithdraw={onWithdrawQueued}
        />
      )}
      {(fileError ?? notice) && (
        <PromptInputNotice
          message={(fileError ?? notice)!}
          onDismiss={fileError ? () => setFileError(null) : onDismissNotice}
        />
      )}
      <PromptInput
        dragging={dragging}
        dropHint="松开以添加图片或附件"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault();
            if (!remote) setDragging(true);
          }
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDropCapture={(event) => {
          setDragging(false);
          const files = [...(event.dataTransfer?.files ?? [])];
          if (!files.length) return;
          event.preventDefault();
          event.stopPropagation();
          void addFiles(files);
        }}
      >
        {(comments.length > 0 || attachments.length > 0 || images.length > 0) && (
          <PromptInputAttachments className="flex flex-wrap items-end">
            {images.map((image, index) => (
              <MessageImage
                key={image.id}
                image={image}
                number={index + 1}
                onRemove={() => {
                  useChatDrafts
                    .getState()
                    .update(draftKey, { images: images.filter((item) => item.id !== image.id) });
                  releaseChatMedia([image.id]);
                }}
              />
            ))}
            {attachments.map((item) => (
              <PromptInputChip
                detail={formatSize(item.size)}
                icon={<FileText />}
                key={item.id}
                label={item.name}
                onRemove={() => onRemoveAttachment(item.id)}
                removeLabel={`移除附件 ${item.name}`}
              />
            ))}
            {comments.length > 0 && (
              <MessageComments className="mb-0" comments={comments} onChange={onCommentsChange} />
            )}
          </PromptInputAttachments>
        )}
        <ComposerEditor
          className="@max-[220px]:[&_[aria-hidden='true']]:truncate"
          handleRef={editorRef}
          hero={hero}
          menu={menuApi}
          menuAria={{
            activeId: menuOpen && index < items.length ? menuOptionId(index) : null,
            listId: menuListId,
            open: menuOpen,
          }}
          onChange={(text) => {
            onChange(
              text,
              searchReferences
                ? [
                    ...new Map(
                      [...savedReferences, ...referenceContext(text, searchResults)].map((ref) => [
                        ref.key,
                        ref,
                      ]),
                    ).values(),
                  ]
                : undefined,
            );
          }}
          onCaret={handleCaret}
          onFiles={addFiles}
          onSend={() => {
            if (canSend && !modelUnavailable && !(remote && busy)) send();
          }}
          placeholderText={
            hero
              ? '有什么可以帮你？'
              : sidechat
                ? '顺便问一句…  @ 引用文件'
                : '回复…  @ 引用文件，/ 指令'
          }
          referenceOptions={referenceOptions}
          value={value}
        />
        <PromptInputToolbar>
          {!remote && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="添加图片或附件"
              onClick={pickFiles}
              title="添加图片或附件"
            >
              <Paperclip />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="引用资料"
            onClick={insertMention}
            title="引用资料（@）"
          >
            <AtSign />
          </Button>
          {!sidechat && !remote && (
            <Popover onOpenChange={openSearchPicker} open={searchPickerOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={
                    selectedSearch ? `联网搜索：${selectedSearch.name}` : '联网搜索：未开启'
                  }
                  title={selectedSearch ? `联网搜索：${selectedSearch.name}` : '联网搜索：未开启'}
                >
                  <Globe className={selectedSearch ? 'text-success' : undefined} />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-64" side="bottom">
                {searchEntries === null ? (
                  <p className="px-2 py-3 text-xs text-ink-3">
                    {searchFailed ? '搜索配置加载失败' : '正在加载搜索配置…'}
                  </p>
                ) : searchEntries.length === 0 ? (
                  <PromptInputSetup
                    actionLabel="打开设置 › 内置能力"
                    message="还没有搜索服务配置，可在设置 › 内置能力 的「网络」分组中添加。"
                    onAction={() => {
                      setSearchPickerOpen(false);
                      navigate({ page: 'settings', section: 'capabilities' });
                    }}
                  />
                ) : (
                  <PromptInputOptionList aria-label="联网搜索">
                    <PromptInputOption
                      active={searchSelectedId === null}
                      className="gap-2"
                      onClick={() => void selectSearchEntry(null)}
                    >
                      <span className="truncate">关闭</span>
                      {searchSelectedId === null && <PromptInputOptionCheck />}
                    </PromptInputOption>
                    {searchEntries.map((entry) => (
                      <PromptInputOption
                        active={entry.id === searchSelectedId}
                        className="gap-2"
                        key={entry.id}
                        onClick={() => void selectSearchEntry(entry.id)}
                      >
                        <span className="truncate">{entry.name}</span>
                        {entry.provider === 'deepseek' && (
                          <span className="shrink-0 text-xs text-ink-3">按次计费</span>
                        )}
                        {entry.id === searchSelectedId && <PromptInputOptionCheck />}
                      </PromptInputOption>
                    ))}
                  </PromptInputOptionList>
                )}
              </PopoverContent>
            </Popover>
          )}
          <div className="flex-1" />
          {tasks.length > 0 && onStopTask && (
            <BackgroundTasks
              formatElapsed={formatDuration}
              onOpenSubagent={(taskId) =>
                void openSubagent(
                  remote ? remoteSessionKey(remote.projectId, taskId) : taskId,
                  navigate,
                )
              }
              onStop={onStopTask}
              tasks={tasks}
            />
          )}
          {configured && contextUsage && (
            <ContextIndicator
              cacheHitLabel="缓存命中率"
              cacheHitRate={cacheHitRateText(contextUsage)}
              usage={contextUsage}
            />
          )}
          {configured && !sidechat && (
            <Popover onOpenChange={setModelPickerOpen} open={modelPickerOpen}>
              <PopoverTrigger asChild>
                <PromptInputTrigger
                  aria-label="模型服务"
                  className={cn(
                    '@max-[220px]:px-1.5',
                    modelUnavailable && 'text-danger hover:text-danger',
                  )}
                  title={modelUnavailable ? `${model}（已停用或被移除，请另选模型）` : model}
                >
                  <span className="truncate @max-[220px]:hidden">
                    {modelUnavailable ? `${model} · 已停用` : model}
                  </span>
                  <Bot className="hidden size-4 @max-[220px]:block" />
                  <ChevronDown className="size-3 @max-[220px]:hidden" />
                </PromptInputTrigger>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80" side="bottom">
                {providers === null ? (
                  providersFailed ? (
                    <p className="px-2 py-3 text-xs text-ink-3">模型列表加载失败</p>
                  ) : (
                    <p className="px-2 py-3 text-xs text-ink-3">正在加载模型列表…</p>
                  )
                ) : remote && providers.length === 0 ? (
                  <p className="p-2 text-xs text-ink-3">服务器没有可用的模型。</p>
                ) : providers.length === 0 ? (
                  <PromptInputSetup
                    actionLabel="打开设置 › 模型服务"
                    message="还没有启用的模型供应商，可在设置 › 模型服务 中添加或启用。"
                    onAction={() => {
                      setModelPickerOpen(false);
                      navigate({ page: 'settings', section: 'providers' });
                    }}
                  />
                ) : (
                  <ModelOptions
                    providers={providers}
                    providerId={providerId}
                    model={model}
                    onModelSelect={(provider, item) => {
                      setModelPickerOpen(false);
                      onModelSelect(provider, item);
                    }}
                  />
                )}
              </PopoverContent>
            </Popover>
          )}
          {configured && !sidechat && (!remote || effortLevels.length > 0) && (
            <Popover onOpenChange={setEffortPickerOpen} open={effortPickerOpen}>
              <PopoverTrigger asChild>
                <PromptInputTrigger
                  aria-label="思考强度"
                  className="@max-[260px]:px-1.5 @max-[160px]:hidden"
                  title="思考强度"
                >
                  <span className="truncate @max-[260px]:hidden">{effort ?? '默认'}</span>
                  <Sparkles className="hidden size-4 @max-[260px]:block" />
                  <ChevronDown className="size-3 @max-[260px]:hidden" />
                </PromptInputTrigger>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                className={effortLevels.length ? 'w-32' : 'w-80'}
                side="bottom"
              >
                {effortLevels.length === 0 ? (
                  <PromptInputSetup
                    actionLabel="打开设置 › 模型服务"
                    message="当前模型尚未配置可选的思考强度档位。在设置中编辑当前模型，勾选其支持的档位并保存。"
                    onAction={() => {
                      setEffortPickerOpen(false);
                      navigate({ page: 'settings', section: 'providers' });
                    }}
                  />
                ) : (
                  <PromptInputOptionList aria-label="思考强度">
                    {effortLevels.map((level) => (
                      <PromptInputOption
                        active={level === effort}
                        key={level}
                        onClick={() => {
                          setEffortPickerOpen(false);
                          onEffortSelect(level);
                        }}
                      >
                        <span className="truncate">{level}</span>
                        {level === effort && <PromptInputOptionCheck />}
                      </PromptInputOption>
                    ))}
                  </PromptInputOptionList>
                )}
              </PopoverContent>
            </Popover>
          )}
          <PromptInputSubmit
            onSend={send}
            onStop={onStop}
            sendable={sendable}
            sendTitle={modelUnavailable ? '这个会话的模型已停用，请先另选模型' : '发送'}
            stoppable={stoppable}
          />
        </PromptInputToolbar>
        {menuOpen && (
          <PromptInputMenu activeIndex={index} id={menuListId} itemCount={items.length}>
            {query !== null && items.length === 0 && (
              <li className="flex min-h-7 items-center px-2 text-xs text-ink-3" role="status">
                {remoteReferences.isPending
                  ? '正在查找文件…'
                  : remoteReferences.isError
                    ? '文件查找失败，请重新输入重试'
                    : '未找到匹配文件'}
              </li>
            )}
            {items.map((item, position) => (
              <PromptInputMenuItem
                icon={
                  'name' in item ? (
                    <SquareTerminal aria-hidden className="size-3.5 shrink-0 text-ink-3" />
                  ) : (
                    <ReferenceIcon
                      title={item.title}
                      session={Boolean(item.session)}
                      className="size-3.5 shrink-0 text-ink-3"
                    />
                  )
                }
                id={menuOptionId(position)}
                key={'name' in item ? item.name : item.key}
                onHover={() => setIndex(position)}
                onSelect={() => handleSelect(position)}
                selected={position === index}
              >
                {'name' in item ? (
                  <>
                    <span className="min-w-0 truncate font-medium text-ink" title={`/${item.name}`}>
                      /{item.name}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs text-ink-3">{item.hint}</span>
                  </>
                ) : item.session ? (
                  <span
                    className="min-w-0 flex-1 truncate font-semibold text-accent-ink"
                    title={item.title}
                  >
                    {item.title}
                  </span>
                ) : (
                  <MentionTitle title={item.title} />
                )}
              </PromptInputMenuItem>
            ))}
          </PromptInputMenu>
        )}
      </PromptInput>
      {showSuggestions && (
        <div
          role="group"
          aria-label="随聊建议"
          className="absolute inset-x-0 top-full mt-2 flex flex-col items-start gap-0.5 pl-1.5"
        >
          {suggestions.map(({ icon: Icon, prompt }) => (
            <Button
              key={prompt}
              variant="ghost"
              size="sm"
              className="max-w-full gap-2 font-normal"
              onClick={() => {
                editorRef.current?.replaceRange(0, value.length, prompt);
                editorRef.current?.focus();
              }}
            >
              <Icon aria-hidden className="size-3.5" />
              <span className="truncate">{prompt}</span>
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

function MentionTitle({ title }: { title: string }) {
  const at = title.lastIndexOf('/');
  const dir = at < 0 ? '' : title.slice(0, at + 1);
  const name = at < 0 ? title : title.slice(at + 1);
  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-1.5" title={title}>
      <span className="min-w-0 truncate font-semibold text-accent-ink">{name}</span>
      {dir && <span className="min-w-0 flex-1 truncate text-xs text-ink-3">{dir}</span>}
    </span>
  );
}
