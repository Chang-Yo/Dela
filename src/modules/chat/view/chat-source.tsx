import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { ChatComment } from '../../../core/protocol/agent';
import type { LucideIcon } from 'lucide-react';
import type { ChatReplyActions, Navigate, Workbench } from '../../../app/module';
import type { SessionResource } from './session-resources';

// 引用候选、文件跳转和回复操作由工作台提供，聊天模块不直接访问工作区状态。

/** @ 引用候选：key 为绝对路径，title 为相对会话 cwd 的路径。 */
export type ReferenceEntry = { key: string; title: string };
export type ReferenceSearch = (
  query: string,
  expanded: boolean,
) => Promise<{ files: ReferenceEntry[]; truncated: boolean }>;

export interface ReferenceSource {
  /** 订阅会话项目内的候选交给 children；projectId 为 null 时列工作区全部文件。
   *  以组件而非 hook 注入：编译器不接手调用经 props 传入的 hook 的组件。 */
  Entries: ComponentType<{
    projectId: string | null;
    cwd: string | null;
    children: (entries: ReferenceEntry[], search?: ReferenceSearch) => ReactNode;
  }>;
  /** 发送前冲盘引用文档的未保存草稿（笔记正文先落盘，模型才能读到最新内容）；
   *  仍无法保存时抛错阻止发送。`source:` 前缀的引用不经此方法（只读资料）。 */
  flushReference?(key: string): Promise<void>;
  openFile?(sessionId: string, path: string, line: number): Promise<void>;
  openResource?(sessionId: string, resource: SessionResource): void;
}

export interface ChatTabSource {
  navigate: Navigate;
  workbench: Workbench;
  draggedTab?(data: DataTransfer): { entryId: string } | { web: ChatComment } | null;
  suggestions?: { icon: LucideIcon; prompt: string }[];
  /** 各模块登记的回复操作，渲染在每条助手回复的正文之后。 */
  replyActions: ChatReplyActions[];
  /** 工作台提供文件候选和发送前保存，其他来源由聊天输入框处理。 */
  referenceSource?: ReferenceSource;
  onSaveNote?(text: string): void;
}

const noEntries: ReferenceEntry[] = [];
export function NoReferenceEntries({
  children,
}: {
  children: (entries: ReferenceEntry[]) => ReactNode;
}) {
  return children(noEntries);
}

const detached: ChatTabSource = {
  navigate: () => false,
  workbench: { open: () => {}, openDocument: () => {}, close: () => {} },
  replyActions: [],
};

const ChatTabSourceContext = createContext<ChatTabSource>(detached);

export function ChatTabSourceProvider({
  source,
  children,
}: {
  source: ChatTabSource;
  children: ReactNode;
}) {
  return <ChatTabSourceContext.Provider value={source}>{children}</ChatTabSourceContext.Provider>;
}

export function useChatTabSource(): ChatTabSource {
  return useContext(ChatTabSourceContext);
}
