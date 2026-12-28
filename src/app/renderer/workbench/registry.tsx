// 内容类型注册表：TabKind → { 组件, 图标, 标题解析 }；workbench 引用内容标签的唯一入口。
import type { ComponentType } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  BotMessageSquare,
  FileText,
  GitCompare,
  Globe,
  MessageSquare,
  MessageSquareDot,
  SquareTerminal,
} from 'lucide-react';
import { ChatTab, ReviewTab, reviewTabTitle, useSessionTabs } from '../../../modules/chat/view';
import { titleOf as entryTitleOf } from '../workspace/entry-dialogs';
import { DocumentTab } from '../../../modules/document/view';
import { TerminalTab } from '../../../modules/terminal/view';
import { BrowserTab, browserTabTitle, useBrowserStore } from '../../../modules/browser/view';
import { useShortcuts } from '../shell/shortcuts';
import { useWorkbenchLayout } from './layout-store';
import { BrowserCommentTargets } from './BrowserLayer';
import { cn } from '../../../ui/lib/cn';
import { fileIconUrl } from '../../../modules/workspace/view';
import { parseChatTabId, type TabId, type TabKind } from '../../../core/protocol/workbench';

export interface TabComponentProps {
  tabId: TabId;
  groupId: string;
}

type ChatTabs = ReturnType<typeof useSessionTabs>;
type BrowserPages = ReturnType<typeof useBrowserStore.getState>['pages'];

export interface TabDescriptor {
  component: ComponentType<TabComponentProps>;
  icon: ComponentType<TabIconProps>;
  title: (tabId: TabId, client: QueryClient, chats: ChatTabs, pages: BrowserPages) => string;
}

type TabIconProps = { className?: string; tabId?: TabId };

function ChatTabIcon({ className }: TabIconProps) {
  return <MessageSquare className={className} />;
}
function SidechatTabIcon({ className }: TabIconProps) {
  return <MessageSquareDot aria-label="旁问" className={className} />;
}
function SubagentTabIcon({ className }: TabIconProps) {
  return <BotMessageSquare aria-label="子会话" className={className} />;
}
function ReviewTabIcon({ className }: TabIconProps) {
  return <GitCompare className={className} />;
}
function TerminalTabIcon({ className }: TabIconProps) {
  return <SquareTerminal className={className} />;
}
function BrowserTabIcon({ className, tabId }: TabIconProps) {
  const icons = useBrowserStore((state) => tabId && state.live[tabId]?.favicons);
  const url = icons?.[0];
  if (!icons || !url || !tabId) return <Globe className={className} />;
  return (
    <img
      key={url}
      alt=""
      className={cn(className, 'object-contain opacity-100')}
      draggable={false}
      referrerPolicy="no-referrer"
      src={url}
      onError={() => useBrowserStore.getState().updateLive(tabId, { favicons: icons.slice(1) })}
    />
  );
}
function BrowserTabContent({ tabId, groupId }: TabComponentProps) {
  const focused = useWorkbenchLayout((state) => state.focus === groupId);
  const bindings = useShortcuts((state) => state.bindings);
  return (
    <BrowserTab
      tabId={tabId}
      bindings={bindings}
      focused={focused}
      CommentTargets={BrowserCommentTargets}
    />
  );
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

const payloadOf = (tabId: TabId) => tabId.slice(tabId.indexOf(':') + 1);

export const registry: Record<TabKind, TabDescriptor> = {
  chat: {
    component: ChatTab,
    icon: ChatTabIcon,
    title: (tabId, _client, chats) => chats[payloadOf(tabId)]?.title || '对话',
  },
  sidechat: {
    component: ChatTab,
    icon: SidechatTabIcon,
    title: (tabId, _client, chats) =>
      chats[parseChatTabId(tabId)?.sessionId ?? '']?.title || '旁问',
  },
  document: {
    component: DocumentTab,
    icon: DocumentTabIcon,
    title: (tabId, client) => entryTitleOf(payloadOf(tabId), client),
  },
  review: { component: ReviewTab, icon: ReviewTabIcon, title: reviewTabTitle },
  terminal: { component: TerminalTab, icon: TerminalTabIcon, title: () => '终端' },
  browser: {
    component: BrowserTabContent,
    icon: BrowserTabIcon,
    title: (tabId, _client, _chats, pages) => browserTabTitle(tabId, pages),
  },
};

export function kindOf(tabId: TabId): TabKind {
  return tabId.slice(0, tabId.indexOf(':')) as TabKind;
}

export function useTabInfo(tabs: TabId[]) {
  const client = useQueryClient();
  const chats = useSessionTabs(tabs.flatMap((tab) => parseChatTabId(tab)?.sessionId ?? []));
  const pages = useBrowserStore((state) => state.pages);
  return {
    titleOf: (tab: TabId) => registry[kindOf(tab)].title(tab, client, chats, pages),
    iconOf: (tab: TabId) =>
      kindOf(tab) === 'chat' && chats[payloadOf(tab)]?.subagent
        ? SubagentTabIcon
        : registry[kindOf(tab)].icon,
  };
}
