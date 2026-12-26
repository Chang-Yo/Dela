// 内容类型注册表：TabKind → { 组件, 图标, 标题解析 }；workbench 引用内容标签的唯一入口。
import type { ComponentType } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  BotMessageSquare,
  FileText,
  GitCompare,
  Globe,
  MessageSquare,
  SquareTerminal,
} from 'lucide-react';
import { ChatTab, ReviewTab, reviewTabTitle, useSessionTabs } from '../../../modules/chat/view';
import { titleOf as entryTitleOf } from '../workspace/entry-dialogs';
import { DocumentTab } from '../../../modules/document/view';
import { TerminalTab } from '../../../modules/terminal/view';
import { BrowserTab, browserTabTitle, useBrowserStore } from '../../../modules/browser/view';
import { fileIconUrl } from '../../../modules/workspace/view';
import type { TabId, TabKind } from '../../../core/protocol/workbench';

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
function SubagentTabIcon({ className }: TabIconProps) {
  return <BotMessageSquare aria-label="子会话" className={className} />;
}
function ReviewTabIcon({ className }: TabIconProps) {
  return <GitCompare className={className} />;
}
function TerminalTabIcon({ className }: TabIconProps) {
  return <SquareTerminal className={className} />;
}
function BrowserTabIcon({ className }: TabIconProps) {
  return <Globe className={className} />;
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
  document: {
    component: DocumentTab,
    icon: DocumentTabIcon,
    title: (tabId, client) => entryTitleOf(payloadOf(tabId), client),
  },
  review: { component: ReviewTab, icon: ReviewTabIcon, title: reviewTabTitle },
  terminal: { component: TerminalTab, icon: TerminalTabIcon, title: () => 'Terminal' },
  browser: {
    component: BrowserTab,
    icon: BrowserTabIcon,
    title: (tabId, _client, _chats, pages) => browserTabTitle(tabId, pages),
  },
};

export function kindOf(tabId: TabId): TabKind {
  return tabId.slice(0, tabId.indexOf(':')) as TabKind;
}

export function useTabInfo(tabs: TabId[]) {
  const client = useQueryClient();
  const chats = useSessionTabs(tabs.filter((tab) => kindOf(tab) === 'chat').map(payloadOf));
  const pages = useBrowserStore((state) => state.pages);
  return {
    titleOf: (tab: TabId) => registry[kindOf(tab)].title(tab, client, chats, pages),
    iconOf: (tab: TabId) =>
      kindOf(tab) === 'chat' && chats[payloadOf(tab)]?.subagent
        ? SubagentTabIcon
        : registry[kindOf(tab)].icon,
  };
}
