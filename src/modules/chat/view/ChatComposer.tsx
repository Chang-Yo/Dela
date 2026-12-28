import {
  ComposerMenu,
  mentionSources,
  optionKey,
  useMentions,
  type MentionSource,
} from './ComposerMenu';
import { ModelOptions } from './ModelOptions';
import { useContext, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebounce } from 'use-debounce';
import { AtSign, Bot, ChevronDown, FileText, Globe, Paperclip, Sparkles } from 'lucide-react';
import { cn } from '../../../ui/lib/cn';
import type { ComposerContext } from './composer-context';
import { ComposerContextBar } from './composer-context-bar';
import { ChatComments } from './ChatComments';
import { ContextIndicator } from '../../../ui/agent/context-indicator';
import {
  PromptInput,
  PromptInputAttachments,
  PromptInputChip,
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
import { Button } from '../../../ui/button';
import { ErrorCard } from '../../../ui/agent/error-card';
import { Skeleton } from '../../../ui/skeleton';
import { Tooltip } from '../../../ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/popover';
import { type ReferenceSearch, useChatTabSource } from './chat-source';
import { ChatDropContext } from './ChatDropArea';
import { useWorkspaceStore } from '../../workspace/view';
import type {
  ChatComment,
  ChatImage,
  ChatMediaView,
  ContextUsageView,
} from '../../../core/protocol/agent';
import type { LlmProviderView } from '../../../core/protocol/llm';
import { SESSION_COMMANDS } from '../../../core/protocol/agent';
import { CHAT_ATTACHMENT_MAX, CHAT_IMAGE_MAX } from '../../../core/protocol/chat-input';
import type { ChatReference } from './use-chat';
import { ComposerEditor, type ComposerEditorHandle, type ComposerMenuKey } from './ComposerEditor';
import { releaseChatMedia, stageAttachmentFile } from './media';
import { MessageImage } from './MessageImage';
import { useChatDrafts } from './drafts';
import { droppedFileReferences, referenceContext, referenceText } from './reference-tokens';
import {
  agentClient,
  capabilitiesClient,
  chatClient,
  llmClient,
  onWebSearchChanged,
} from './client';
import { friendlyError } from '../../../ui/lib/friendly-error';

type MenuState = { kind: 'slash' | 'mention' | 'session'; query: string; start: number } | null;

/** 检测光标前的 /、@ 或 # 触发词；单独输入也打开候选（空查询）。「# 」是 Markdown 标题，不触发。 */
function detectMenu(text: string, caret: number): MenuState {
  const before = text.slice(0, caret);
  const slash = /(?:^|\s)\/([^\s]{0,30})$/.exec(before);
  if (slash) return { kind: 'slash', query: slash[1]!, start: caret - slash[1]!.length - 1 };
  const mention = /(?:^|[\s\p{Script=Han}，。！？：；、（【])[@＠]([^\s@＠]{0,200})$/u.exec(before);
  if (mention)
    return { kind: 'mention', query: mention[1]!, start: caret - mention[1]!.length - 1 };
  const session = /(?:^|\s)#([^\s#]{0,200})$/.exec(before);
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

function mergeReferences(...groups: ChatReference[][]) {
  const refs = new Map<string, ChatReference>();
  for (const group of groups) for (const ref of group) refs.set(ref.key, ref);
  return [...refs.values()];
}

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
  sessionId,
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
}: {
  /** 运行中插队、还没送达的消息；非空时显示在输入框上方，可整体撤回。 */
  queued?: string[];
  onWithdrawQueued?: () => void;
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
  onModelSelect: (provider: LlmProviderView, model: string) => void;
  /** 当前推理强度档位；未配置时为 null，显示「默认」并提供设置入口。 */
  effort: string | null;
  effortLevels: string[];
  onEffortSelect: (level: string) => void;
  referenceOptions: ChatReference[];
  searchReferences?: ReferenceSearch;
  attachments: ChatMediaView[];
  comments: ChatComment[];
  onCommentsChange: (comments: ChatComment[]) => void;
  sessionId: string;
  images: ChatImage[];
  onAddAttachmentView: (view: ChatMediaView) => void;
  onRemoveAttachment: (id: string) => void;
  contextUsage?: ContextUsageView | null;
  hero?: boolean;
}) {
  const { navigate, suggestions } = useChatTabSource();
  const editorRef = useRef<ComposerEditorHandle | null>(null);
  const focusRequested = useChatDrafts((state) => state.focusSessionId === sessionId);
  useEffect(() => {
    if (!focusRequested || !editorRef.current) return;
    editorRef.current.focus('end');
    useChatDrafts.setState({ focusSessionId: null });
  }, [focusRequested]);
  const [menu, setMenu] = useState<MenuState>(null);
  const [source, setSource] = useState<MentionSource>('all');
  const [activeKey, setActiveKey] = useState<string | null>(null);
  // 菜单 id 逐实例唯一：同页可同时挂多个会话的 composer。
  const menuListId = `${useId()}-list`;
  const menuOptionId = (position: number) => `${menuListId}-option-${position}`;
  const dropRef = useContext(ChatDropContext);
  const [fileError, setFileError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const query =
    searchReferences && menu?.kind === 'mention' && (source === 'all' || source === 'file')
      ? menu.query
      : null;
  const [searchTerm] = useDebounce(query, 150);
  const expanded = source === 'file';
  const remoteReferences = useQuery({
    queryKey: ['chat', 'referenceSearch', sessionId, query, expanded],
    queryFn:
      searchReferences && query !== null && query === searchTerm
        ? () => searchReferences(query, expanded)
        : skipToken,
    gcTime: 0,
  });
  const searchResults = remoteReferences.data?.files ?? noReferences;
  const mentions = useMentions(
    sessionId,
    menu && menu.kind !== 'slash' ? menu.query : null,
    menu?.kind === 'session' ? 'session' : source,
    suppliedReferences,
    searchReferences ? searchResults : undefined,
  );
  const savedReferences = useChatDrafts(
    (state) => state.drafts[sessionId]?.references ?? noReferences,
  );
  const referenceOptions =
    savedReferences.length || searchResults.length
      ? mergeReferences(suppliedReferences, savedReferences, searchResults)
      : suppliedReferences;
  const send = () => onSend(referenceContext(value, referenceOptions));
  const customCommands = useQuery({
    queryKey: ['settings', 'commands'],
    queryFn: () => agentClient['list-commands']({}),
  }).data;
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const providerQuery = useQuery({
    queryKey: ['llm', 'list'],
    queryFn: () => llmClient.list(),
    enabled: Boolean(window.dela) && modelPickerOpen,
  });
  const providers = providerQuery.data?.filter((view) => view.enabled) ?? null;
  const [effortPickerOpen, setEffortPickerOpen] = useState(false);
  // 首轮发送后输入框会重新挂载，需读回上次选择的搜索服务。服务配置由设置页管理。
  const [searchPickerOpen, setSearchPickerOpen] = useState(false);
  const searchQuery = useQuery({
    queryKey: webSearchOptionsKey,
    queryFn: () => capabilitiesClient.listWebSearchOptions(),
    enabled: Boolean(window.dela),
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
          ...(sidechat ? [] : SESSION_COMMANDS).map((command) => ({
            name: command.name,
            prompt: `/${command.name} `,
            hint: ['argumentHint' in command ? command.argumentHint : '', command.description]
              .filter(Boolean)
              .join(' · '),
          })),
        ].filter((command) => command.name.includes(menu.query))
      : [];
  const items = menu?.kind === 'slash' ? slashItems : mentions.items;
  const menuOpen =
    menu !== null && (items.length > 0 || menu.kind === 'mention' || !!mentions.status);
  const index =
    activeKey === null
      ? 0
      : Math.max(
          0,
          items.findIndex((item) => optionKey(item) === activeKey),
        );
  const remoteStatus =
    query !== null && remoteReferences.isError
      ? '文件查找失败，请重新输入重试'
      : query !== null && remoteReferences.isPending && !items.length
        ? '正在查找文件…'
        : remoteReferences.data?.truncated
          ? expanded
            ? '还有更多文件，继续输入缩小范围'
            : '切换到「文件」查看更多'
          : null;
  const status = remoteStatus ?? mentions.status ?? (!items.length ? '没有匹配的结果' : null);

  const changeSource = (next: MentionSource) => {
    setSource(next);
    setActiveKey(null);
    editorRef.current?.focus();
  };

  const handleCaret = (text: string, caret: number) => {
    if (fileError) setFileError(null);
    const next = detectMenu(text, caret);
    if (next?.kind !== menu?.kind || next?.start !== menu?.start) setSource('all');
    if (next?.query !== menu?.query || next?.start !== menu?.start) setActiveKey(null);
    setMenu(next);
  };

  const remember = (refs: ChatReference[]) => {
    useChatDrafts
      .getState()
      .update(sessionId, { references: mergeReferences(savedReferences, refs) });
  };

  const handleSelect = (position: number) => {
    if (!menu) return;
    const caret = editorRef.current?.selectionStart() ?? value.length;
    if (menu.kind === 'slash') {
      const command = slashItems[position];
      if (!command) return;
      editorRef.current?.replaceRange(menu.start, caret, command.prompt);
    } else {
      const option = mentions.items[position];
      if (!option) return;
      if (option.kind === 'web') {
        editorRef.current?.replaceRange(menu.start, caret, '');
        onCommentsChange([
          ...comments,
          { source: option.source, quote: option.title, comment: '' },
        ]);
      } else {
        editorRef.current?.replaceRange(menu.start, caret, referenceText(option) + ' ');
        if (option.kind) remember([{ key: option.key, title: option.title, kind: option.kind }]);
      }
    }
    setMenu(null);
    setActiveKey(null);
    editorRef.current?.focus();
  };

  const insertMention = () => {
    const caret = editorRef.current?.selectionStart() ?? value.length;
    const existing = detectMenu(value, caret);
    if (existing?.kind === 'mention') {
      setMenu(existing);
      setSource('all');
      setActiveKey(null);
    } else {
      editorRef.current?.insertAt(caret, /\S$/.test(value.slice(0, caret)) ? ' @' : '@');
    }
    editorRef.current?.focus();
  };

  const addViews = (views: ChatMediaView[]) => {
    const store = useChatDrafts.getState();
    let fileCount = attachments.length;
    for (const view of views) {
      if (view.kind === 'image') {
        const current = useChatDrafts.getState().drafts[sessionId]?.images ?? [];
        if (current.length >= CHAT_IMAGE_MAX) {
          releaseChatMedia([view.id]);
          setFileError(`图片最多 ${CHAT_IMAGE_MAX} 张`);
          continue;
        }
        if (view.previewUrl) queryClient.setQueryData(['chat', 'media', view.id], view.previewUrl);
        store.update(sessionId, { images: [...current, { id: view.id, name: view.name }] });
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
    setFileError(null);
    const staged: ChatMediaView[] = [];
    for (const file of files) {
      try {
        staged.push(await stageAttachmentFile(file));
      } catch (error) {
        setFileError(friendlyError(error));
      }
    }
    addViews(staged);
  };

  useImperativeHandle(dropRef, () => (drop) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    if ('files' in drop) {
      void addFiles(drop.files);
      return;
    }
    if ('web' in drop) {
      onCommentsChange([...comments, drop.web]);
      return;
    }
    const caret = editor.selectionStart();
    const space = /\S$/.test(value.slice(0, caret)) ? ' ' : '';
    const refs = droppedFileReferences(
      drop.entryIds,
      drop.projectId,
      useWorkspaceStore.getState().workspace.entries,
      referenceOptions,
    );
    if (refs.length) {
      editor.insertAt(caret, space + refs.map(referenceText).join(' ') + ' ');
      if (searchReferences) remember(refs);
    }
    if (refs.length < new Set(drop.entryIds).size)
      setFileError('部分文件不在当前对话可引用的范围内');
  });

  const pickFiles = async () => {
    setFileError(null);
    try {
      addViews(await chatClient.pickMedia());
    } catch (error) {
      setFileError(friendlyError(error));
    }
  };

  const menuApi = {
    onKey: (key: ComposerMenuKey): boolean => {
      if (!menuOpen) return false;
      if (key === 'close') {
        setMenu(null);
        setActiveKey(null);
        return true;
      }
      if (key === 'previous' || key === 'next') {
        if (menu.kind !== 'mention') return false;
        const next = mentionSources.indexOf(source) + (key === 'next' ? 1 : -1);
        changeSource(mentionSources[(next + mentionSources.length) % mentionSources.length]!);
        return true;
      }
      if (!items.length)
        return (
          key === 'select' &&
          (!menu.query || !!mentions.loading || (query !== null && remoteReferences.isPending))
        );
      if (key === 'down' || key === 'up') {
        const next = (index + (key === 'down' ? 1 : -1) + items.length) % items.length;
        setActiveKey(optionKey(items[next]!));
        return true;
      }
      handleSelect(index);
      return true;
    },
  };

  const canSend =
    value.trim().length > 0 || images.length > 0 || attachments.length > 0 || comments.length > 0;

  const sendable = configured && !modelUnavailable && canSend;
  // 主对话可以边回答边插队发送，旁问运行时只提供停止。
  const canSteer = busy && !sidechat && canSend;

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
      setFileError(friendlyError(cause));
      setSearchPickerOpen(false);
    }
  };

  const selectedSearch = searchEntries?.find(({ id }) => id === searchSelectedId) ?? null;
  const showSuggestions =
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
      <PromptInput>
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
                    .update(sessionId, { images: images.filter((item) => item.id !== image.id) });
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
              <ChatComments comments={comments} onChange={onCommentsChange} />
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
          onChange={(text) =>
            onChange(
              text,
              searchResults.length
                ? mergeReferences(savedReferences, referenceContext(text, searchResults))
                : undefined,
            )
          }
          onCaret={handleCaret}
          onFiles={addFiles}
          onSend={() => {
            if (canSend && !modelUnavailable) send();
          }}
          placeholderText={
            hero ? '有什么可以帮你？' : sidechat ? '顺便问一句…  @ 引用' : '回复…  @ 引用，/ 指令'
          }
          referenceOptions={referenceOptions}
          value={value}
        />
        <PromptInputToolbar className="@max-sm:gap-0.5 @max-sm:px-1.5 @max-2xs:flex-wrap @max-2xs:justify-end @max-3xs:gap-x-0">
          <Tooltip content="添加图片或附件">
            <Button variant="ghost" size="icon-sm" aria-label="添加图片或附件" onClick={pickFiles}>
              <Paperclip />
            </Button>
          </Tooltip>
          <Tooltip content="引用资料（@）">
            <Button variant="ghost" size="icon-sm" aria-label="引用资料" onClick={insertMention}>
              <AtSign />
            </Button>
          </Tooltip>
          {!sidechat && (
            <Popover onOpenChange={openSearchPicker} open={searchPickerOpen}>
              <Tooltip
                content={selectedSearch ? `联网搜索：${selectedSearch.name}` : '联网搜索：未开启'}
              >
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={
                      selectedSearch ? `联网搜索：${selectedSearch.name}` : '联网搜索：未开启'
                    }
                  >
                    <Globe className={selectedSearch ? 'text-success' : undefined} />
                  </Button>
                </PopoverTrigger>
              </Tooltip>
              <PopoverContent align="start" className="w-64" side={hero ? 'bottom' : 'top'}>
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
          {configured && contextUsage && (
            <ContextIndicator
              cacheHitLabel="缓存命中率"
              cacheHitRate={cacheHitRateText(contextUsage)}
              usage={contextUsage}
            />
          )}
          {configured && (
            <Popover onOpenChange={setModelPickerOpen} open={modelPickerOpen}>
              <Tooltip
                content={modelUnavailable ? `${model}（已停用或被移除，请另选模型）` : model}
              >
                <PopoverTrigger asChild>
                  <PromptInputTrigger
                    aria-label="模型服务"
                    className={cn(
                      '@max-2xs:w-7 @max-2xs:shrink-0 @max-2xs:px-0',
                      modelUnavailable && 'text-danger hover:text-danger',
                    )}
                  >
                    <span className="truncate @max-2xs:hidden">
                      {modelUnavailable ? `${model} · 已停用` : model}
                    </span>
                    <Bot className="hidden size-4 @max-2xs:block" />
                    <ChevronDown className="size-3 @max-2xs:hidden" />
                  </PromptInputTrigger>
                </PopoverTrigger>
              </Tooltip>
              <PopoverContent align="end" className="w-80" side={hero ? 'bottom' : 'top'}>
                {providers === null ? (
                  providerQuery.isError ? (
                    <ErrorCard
                      className="my-0"
                      reason={friendlyError(providerQuery.error)}
                      onRetry={() => void providerQuery.refetch()}
                    />
                  ) : (
                    <div
                      aria-label="正在加载模型列表"
                      role="status"
                      className="grid gap-3 px-2 py-3"
                    >
                      <Skeleton className="h-3 w-1/3" />
                      <Skeleton className="h-4 w-3/4" />
                      <Skeleton className="h-4 w-3/5" />
                    </div>
                  )
                ) : providers.length === 0 ? (
                  <PromptInputSetup
                    actionLabel="打开设置 › 模型服务"
                    message="还没有启用的模型服务商，可在设置 › 模型服务 中添加或启用。"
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
          {configured && (
            <Popover onOpenChange={setEffortPickerOpen} open={effortPickerOpen}>
              <Tooltip content={effort ? `思考强度 · ${effort}` : '思考强度'}>
                <PopoverTrigger asChild>
                  <PromptInputTrigger
                    aria-label="思考强度"
                    className="shrink-0 @max-xs:w-7 @max-xs:px-0"
                  >
                    <span className="@max-xs:hidden">{effort ?? '默认'}</span>
                    <Sparkles className="hidden size-4 @max-xs:block" />
                    <ChevronDown className="size-3 @max-xs:hidden" />
                  </PromptInputTrigger>
                </PopoverTrigger>
              </Tooltip>
              <PopoverContent
                align="end"
                className={effortLevels.length ? 'w-32' : 'w-80'}
                side={hero ? 'bottom' : 'top'}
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
            canStop={canSteer}
            onSend={send}
            onStop={onStop}
            sendable={sendable}
            sendTitle={
              modelUnavailable ? '当前模型已停用，请先另选模型' : canSteer ? '插队发送' : '发送'
            }
            stoppable={busy && !canSteer}
          />
        </PromptInputToolbar>
        {menuOpen && (
          <ComposerMenu
            key={`${menu.kind}:${source}:${menu.query}`}
            id={menuListId}
            items={items}
            index={index}
            source={menu.kind === 'mention' ? source : null}
            status={status}
            onSourceChange={changeSource}
            onSelect={handleSelect}
            onHover={(item) => setActiveKey(optionKey(item))}
            onAttach={() => {
              editorRef.current?.replaceRange(menu.start, editorRef.current.selectionStart(), '');
              setMenu(null);
              void pickFiles();
            }}
          />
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
