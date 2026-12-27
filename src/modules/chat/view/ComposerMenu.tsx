import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Paperclip, SquareTerminal } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { SESSION_LIST_LIMIT } from '../../../core/protocol/agent';
import { browserPageId, webSource } from '../../browser/contract';
import { useBrowserStore } from '../../browser/view';
import { Button } from '../../../ui/button';
import { PromptInputMenu, PromptInputMenuItem } from '../../../ui/agent/prompt-input';
import { capabilitiesClient, chatClient } from './client';
import type { ChatReference } from './drafts';
import { capabilityReference, referenceLabel, sessionReferences } from './reference-tokens';
import { ReferenceIcon } from './ReferenceIcon';

export const mentionSources = ['all', 'file', 'session', 'web', 'skill', 'mcp'] as const;
export type MentionSource = (typeof mentionSources)[number];
const labels = {
  all: '全部',
  file: '文件',
  session: '会话',
  web: '网页',
  skill: '技能',
  mcp: 'MCP',
};
const empty = {
  all: '暂时没有可引用的内容',
  file: '当前会话没有可引用的文件',
  session: '这里还没有其他会话',
  web: '在 Dela 浏览器中打开网页后，可以在这里引用',
  skill: '当前会话没有启用的技能',
  mcp: '在设置中添加并启用 MCP 服务后，可以在这里引用',
};

type Mention = (
  | ChatReference
  | {
      kind: 'web';
      key: string;
      title: string;
      source: NonNullable<ReturnType<typeof webSource>>;
    }
) & { hint?: string };
type Command = { name: string; prompt: string; hint: string };
type Option = Mention | Command;

export function optionKey(item: Option) {
  return 'name' in item ? item.name : item.key;
}

export function useMentions(
  sessionId: string,
  query: string | null,
  source: MentionSource,
  references: ChatReference[],
  remoteFiles?: ChatReference[],
) {
  const include = (kind: MentionSource) => query !== null && (source === 'all' || source === kind);
  const recent = include('session') ? references.filter((ref) => ref.kind === 'session') : [];
  // 侧栏只缓存最近一页，会话候选中还去掉了自己。可能还有更早记录时才补查。
  const needsHistory = recent.length >= SESSION_LIST_LIMIT - 1;
  const history = useQuery({
    queryKey: ['chat', 'referenceSessions', sessionId],
    queryFn: () => chatClient.referenceSessions(sessionId),
    enabled: needsHistory,
  });
  const skills = useQuery({
    queryKey: ['chat', 'sessionSkills', sessionId],
    queryFn: () => chatClient.sessionSkills(sessionId),
    enabled: include('skill'),
  });
  const servers = useQuery({
    queryKey: ['capabilities', 'listMcpServers'],
    queryFn: () => capabilitiesClient.listMcpServers(),
    enabled: include('mcp'),
  });
  const pages = useBrowserStore(
    useShallow(({ live, pages }) =>
      include('web')
        ? Object.fromEntries(Object.entries(pages).filter(([id]) => live[id]?.contentsId))
        : {},
    ),
  );
  const items: Mention[] = [];
  if (query === null) return { items };
  const groups: Record<Exclude<MentionSource, 'all'>, Mention[]> = {
    file: [],
    session: [],
    web: [],
    skill: [],
    mcp: [],
  };
  const term = query.toLowerCase();
  const matches = (item: Mention) =>
    !term || item.title.toLowerCase().includes(term) || item.hint?.toLowerCase().includes(term);
  if (include('file')) {
    groups.file = (remoteFiles ?? references).filter((ref) => !ref.kind && matches(ref));
  }
  if (include('session')) {
    const sessions =
      needsHistory && history.data ? sessionReferences(history.data, sessionId) : recent;
    groups.session = sessions.filter(matches);
  }
  for (const [id, page] of Object.entries(pages)) {
    const web = webSource('web-page', browserPageId(id), page.url, page.title);
    if (!web) continue;
    const item = { kind: 'web' as const, key: id, title: web.title, hint: web.url, source: web };
    if (matches(item)) groups.web.push(item);
  }
  if (include('skill') && !skills.isError) {
    for (const { name, description } of skills.data ?? []) {
      const item = { ...capabilityReference({ kind: 'skill', name }), hint: description };
      if (matches(item)) groups.skill.push(item);
    }
  }
  if (include('mcp') && !servers.isError) {
    for (const server of servers.data ?? []) {
      if (!server.enabled) continue;
      const state =
        server.status === 'needs-auth'
          ? '需要登录'
          : server.status === 'error'
            ? '连接失败'
            : server.toolCount === null
              ? ''
              : `${server.toolCount} 个工具`;
      const item = {
        ...capabilityReference({ kind: 'mcp', name: server.name }),
        hint: state ? `MCP · ${state}` : 'MCP',
      };
      if (matches(item)) groups.mcp.push(item);
    }
  }

  // 各来源轮流显示，项目文件再多也能在首屏选中会话或技能。
  const lists = Object.values(groups).filter((list) => list.length);
  if (term) {
    const rank = (item: Mention) => {
      const name = (item.kind ? item.title : referenceLabel(item)).toLowerCase();
      if (name === term) return 0;
      if (name.startsWith(term)) return 1;
      return item.title.toLowerCase().includes(term) ? 2 : 3;
    };
    for (const list of lists) list.sort((a, b) => rank(a) - rank(b));
    lists.sort((a, b) => rank(a[0]!) - rank(b[0]!));
  }
  for (let row = 0; lists.some((list) => row < list.length); row++) {
    for (const list of lists) {
      const item = list[row];
      if (item) items.push(item);
    }
  }
  const failed = [
    needsHistory && history.isError && '较早会话',
    include('skill') && skills.isError && '技能',
    include('mcp') && servers.isError && 'MCP',
  ].filter(Boolean);
  const loading =
    (needsHistory && history.isPending) ||
    (include('skill') && skills.isPending) ||
    (include('mcp') && servers.isPending);
  const status = failed.length
    ? `${failed.join('、')}加载失败，请重新打开重试`
    : loading && !items.length
      ? '正在查找…'
      : !items.length && !term
        ? empty[source]
        : null;
  return { items, status, loading };
}

export function ComposerMenu({
  id,
  items,
  index,
  source,
  status,
  onSourceChange,
  onHover,
  onSelect,
  onAttach,
}: {
  id: string;
  items: Option[];
  index: number;
  source: MentionSource | null;
  status?: string | null;
  onSourceChange: (source: MentionSource) => void;
  onHover: (item: Option) => void;
  onSelect: (position: number) => void;
  onAttach: () => void;
}) {
  // 网格保留整份列表的滚动高度，只挂载视口附近和键盘选中的行。
  const [first, setFirst] = useState(0);
  const start = Math.max(0, Math.min(first, items.length) - 12);
  const end = Math.min(items.length, first + 24);
  const positions = Array.from({ length: end - start }, (_, i) => start + i);
  if (index < start) positions.unshift(index);
  if (index >= end && index < items.length) positions.push(index);
  return (
    <PromptInputMenu
      header={
        source && (
          <div
            role="group"
            aria-label="引用来源"
            className="flex flex-wrap items-center gap-0.5 pb-1"
            onMouseDown={(event) => event.preventDefault()}
          >
            {mentionSources.map((kind) => (
              <Button
                key={kind}
                variant="ghost"
                size="sm"
                aria-pressed={kind === source}
                className="px-2 aria-pressed:bg-selected aria-pressed:text-ink @max-sm:px-1.5 @max-xs:px-1"
                onClick={() => onSourceChange(kind)}
              >
                {labels[kind]}
              </Button>
            ))}
            <Button
              variant="ghost"
              size="sm"
              aria-label="附件"
              title="添加图片或附件"
              className="ml-auto @max-sm:px-1.5"
              onClick={onAttach}
            >
              <Paperclip className="size-3.5" />
              <span className="@max-sm:hidden">附件</span>
            </Button>
          </div>
        )
      }
      footer={
        status && (
          <div className="flex min-h-7 items-center px-2 text-xs text-ink-3" role="status">
            {status}
          </div>
        )
      }
      id={id}
      aria-label={source ? labels[source] : '候选'}
      style={{
        gridTemplateRows: items.length
          ? `repeat(${items.length}, calc(var(--spacing) * 7))`
          : undefined,
      }}
      onScroll={({ currentTarget }) => {
        if (currentTarget.scrollHeight)
          setFirst(
            Math.floor((currentTarget.scrollTop * items.length) / currentTarget.scrollHeight),
          );
      }}
    >
      {positions.map((position) => {
        const item = items[position]!;
        return (
          <PromptInputMenuItem
            style={{ gridRow: position + 1 }}
            icon={
              'name' in item ? (
                <SquareTerminal aria-hidden className="size-3.5 shrink-0 text-ink-3" />
              ) : (
                <ReferenceIcon
                  title={item.title}
                  kind={item.kind ?? 'file'}
                  className="size-3.5 shrink-0 text-ink-3"
                />
              )
            }
            id={`${id}-option-${position}`}
            key={optionKey(item)}
            aria-posinset={position + 1}
            aria-setsize={items.length}
            onHover={() => onHover(item)}
            onSelect={() => onSelect(position)}
            selected={position === index}
          >
            {'name' in item ? (
              <>
                <span className="min-w-0 truncate font-medium text-ink" title={`/${item.name}`}>
                  /{item.name}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs text-ink-3">{item.hint}</span>
              </>
            ) : (
              <MentionTitle item={item} />
            )}
          </PromptInputMenuItem>
        );
      })}
    </PromptInputMenu>
  );
}

function MentionTitle({ item }: { item: Mention }) {
  const name = item.kind ? item.title : referenceLabel(item);
  const detail = item.kind ? item.hint : item.title.slice(0, item.title.length - name.length);
  return (
    <span
      className="flex min-w-0 flex-1 items-baseline gap-1.5"
      title={item.hint ? `${item.title}\n${item.hint}` : item.title}
    >
      <span className="min-w-0 truncate font-semibold text-accent-ink">{name}</span>
      {detail && <span className="min-w-0 flex-1 truncate text-xs text-ink-3">{detail}</span>}
    </span>
  );
}
