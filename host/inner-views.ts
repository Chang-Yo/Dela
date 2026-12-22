import type { ComponentType, ReactNode, RefObject } from 'react';
import type { LlmProviderView } from '@dela-agent/platform/protocol/llm';
import type { WorkspaceEntry } from '@dela-agent/platform/protocol/workbench';
import type { SelectionContext } from '@dela-agent/platform/protocol/selection';
import type { NoticeKind } from './module';

export type Notices = ComponentType<{
  children(kinds: Record<string, NoticeKind>): ReactNode;
}>;

type Provider = Pick<LlmProviderView, 'id' | 'name' | 'models'>;
export interface ModelOptionsProps {
  providers: Provider[];
  providerId: string | null;
  model: string;
  onModelSelect(provider: Provider, model: string): void;
}

/** 只在编辑自动化任务时订阅项目，查看执行结果时复用会话页。 */
export interface AutomationHost {
  Notices: Notices;
  ChatTab: ComponentType<{ tabId: `chat:${string}` }>;
  Projects: ComponentType<{ children(entries: WorkspaceEntry[]): ReactNode }>;
  ModelOptions: ComponentType<ModelOptionsProps>;
  listModels(): Promise<LlmProviderView[]>;
}

export interface ExplanationProps {
  title: string;
  selection: string;
  context: SelectionContext;
  entryId?: string;
  onClose(): void;
}
export interface ExplanationView {
  renderText(text: string, busy: boolean, animate: boolean): ReactNode;
  renderComments(
    root: RefObject<HTMLDivElement | null>,
    entryId: string | undefined,
    source: string,
  ): ReactNode;
}
