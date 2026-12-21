// 内容类型注册表：TabKind → { 组件, 图标, 标题解析 }；workbench 引用内容标签的唯一入口。
import type { ComponentType } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { FileText, GitCompare, MessageSquare, SquareTerminal } from 'lucide-react';
import { ChatTab, ReviewTab, reviewTabTitle, useSessions } from '../../../modules/chat/view';
import { titleOf as entryTitleOf } from '../workspace/entry-dialogs';
import { DocumentTab } from '../../../modules/document/view';
import { TerminalTab } from '../../../modules/terminal/view';
import { fileIconUrl } from '../../../modules/workspace/view';
import type { ChatSessionSummary } from '@dela-agent/platform/protocol/agent';
import type { TabId, TabKind } from '@dela-agent/workbench/layout';

export interface TabComponentProps {
  tabId: TabId;
  groupId: string;
}

type SessionLists = Record<string, ChatSessionSummary[]>;

export interface TabDescriptor {
  component: ComponentType<TabComponentProps>;
  icon: ComponentType<TabIconProps>;
  title: (tabId: TabId, client: QueryClient, lists: SessionLists) => string;
}

type TabIconProps = { className?: string; tabId?: TabId };

function ChatTabIcon({ className }: TabIconProps) {
  return <MessageSquare className={className} />;
}
function ReviewTabIcon({ className }: TabIconProps) {
  return <GitCompare className={className} />;
}
function TerminalTabIcon({ className }: TabIconProps) {
  return <SquareTerminal className={className} />;
}
function DocumentTabIcon({ className, tabId }: TabIconProps) {
  const client = useQueryClient();
  const url = tabId ? fileIconUrl(entryTitleOf(payloadOf(tabId), client)) : null;
  return url ? (
    <img alt="" draggable={false} src={url} className={className} />
  ) : (
    <FileText aria-hidden className={className} />
  );
}

function chatTitleOf(sessionId: string, lists: SessionLists): string {
  for (const list of Object.values(lists)) {
    const hit = list.find((session) => session.id === sessionId);
    if (hit) return hit.title || '新对话';
  }
  const chat = useSessions.getState().chats[sessionId];
  if (chat?.subagent) return chat.subagent.description;
  return chat && chat.messages.length === 0 ? '新对话' : '对话';
}

const payloadOf = (tabId: TabId) => tabId.slice(tabId.indexOf(':') + 1);

export const registry: Record<TabKind, TabDescriptor> = {
  chat: {
    component: ChatTab,
    icon: ChatTabIcon,
    title: (tabId, _client, lists) => chatTitleOf(payloadOf(tabId), lists),
  },
  document: {
    component: DocumentTab,
    icon: DocumentTabIcon,
    title: (tabId, client) => entryTitleOf(payloadOf(tabId), client),
  },
  review: { component: ReviewTab, icon: ReviewTabIcon, title: reviewTabTitle },
  terminal: { component: TerminalTab, icon: TerminalTabIcon, title: () => 'Terminal' },
};

export function kindOf(tabId: TabId): TabKind {
  return tabId.slice(0, tabId.indexOf(':')) as TabKind;
}

export function useTabTitles() {
  const client = useQueryClient();
  const lists = useSessions((state) => state.lists);
  return (tabId: TabId) => registry[kindOf(tabId)].title(tabId, client, lists);
}

export function iconOf(tabId: TabId): ComponentType<TabIconProps> {
  return registry[kindOf(tabId)].icon;
}
