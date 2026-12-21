import { PdfActions } from './pdf-actions';
import { MomentActions } from './MomentActions';
import { EditorProvider } from '@dela/editor/host';
import { workspaceClient } from '../../workspace/view';
import { parseRemoteNodeId, noteAssetUrl } from '../../workspace/contract';
import { useDocumentDrafts } from './drafts';
import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { Navigate, SourceDocumentProps } from '../../../app/module';
import type { DocumentContent } from '@dela/platform/protocol/workbench';
import type { TabId } from '@dela/workbench/layout';
import type { ShortcutActionId } from '../../settings/contract';

export interface LoadedDocument {
  content: DocumentContent;
  source?: { id: string; document: ComponentType<SourceDocumentProps> };
  watchesDisk?: boolean;
}

/** 外壳提供资料阅读器、导航与标签操作，文档模块负责显示。 */
export interface ContentLoader {
  selectionAction?: {
    label: string;
    Icon: ComponentType<{ className?: string }>;
    Panel: ComponentType<{
      title: string;
      selection: string;
      context: import('@dela/platform/protocol/selection').SelectionContext;
      entryId?: string;
      onClose: () => void;
    }>;
  };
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
  return (
    <ContentLoaderContext.Provider value={loader}>
      <EditorProvider
        value={{
          ...loader,
          drafts: useDocumentDrafts,
          isRemote: (id) => Boolean(parseRemoteNodeId(id)),
          openFile: (id) => workspaceClient.openFile(id),
          openLocal: (id) => workspaceClient.openLocal(id),
          resolveImage: noteAssetUrl,
          resolveDocumentLink: (input) => workspaceClient.resolveDocumentLink(input),
          saveImage: async (id, file) =>
            workspaceClient.saveNoteImage({
              id,
              name: file.name,
              bytes: new Uint8Array(await file.arrayBuffer()),
            }),
        }}
      >
        <PdfActions.Provider value={{ MomentActions, selectionAction: loader.selectionAction }}>
          {children}
        </PdfActions.Provider>
      </EditorProvider>
    </ContentLoaderContext.Provider>
  );
}

export function useContentLoader(): ContentLoader {
  const loader = useContext(ContentLoaderContext);
  if (!loader) throw new Error('ContentLoaderProvider 未挂载');
  return loader;
}
