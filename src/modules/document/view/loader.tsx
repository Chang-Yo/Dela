import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { Navigate, SourceDocumentProps } from '../../../app/module';
import type { DocumentContent, TabId } from '@dela/platform/protocol/workbench';
import type { ShortcutActionId } from '../../settings/contract';

export interface LoadedDocument {
  content: DocumentContent;
  source?: { id: string; document: ComponentType<SourceDocumentProps> };
  watchesDisk?: boolean;
}

/** 外壳提供资料阅读器、导航与标签操作，文档模块负责显示。 */
export interface ContentLoader {
  loadDocument(tabKey: TabId): Promise<LoadedDocument>;
  /** 文档内链接分流：站内文件开预览标签，其余交主进程（模块认领的回应用内，否则走系统浏览器）。 */
  openLink(url: string): void;
  /** 打开文件并返回所在分栏，供文档定位到指定章节。 */
  openDocument?(entryId: string): string | undefined;
  navigate: Navigate;
  documentShortcut?(event: KeyboardEvent, groupId: string): ShortcutActionId | null;
  /** 提示文案展示真实键位：用户改过绑定后文案不必跟着改。 */
  documentShortcutKeys?(id: ShortcutActionId): string[];
  onEdit?(entryId: string): void;
  saveAsNewFile?(entryId: string, text: string): void;
}

const ContentLoaderContext = createContext<ContentLoader | null>(null);

export function ContentLoaderProvider({
  loader,
  children,
}: {
  loader: ContentLoader;
  children: ReactNode;
}) {
  return <ContentLoaderContext.Provider value={loader}>{children}</ContentLoaderContext.Provider>;
}

export function useContentLoader(): ContentLoader {
  const loader = useContext(ContentLoaderContext);
  if (!loader) throw new Error('ContentLoaderProvider 未挂载');
  return loader;
}
