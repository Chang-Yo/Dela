// 文档的显示模式、阅读位置与 CodeMirror 快照仅在本次运行内保留，关闭文档时释放。
import { create } from 'zustand';
import type { EditorState } from '@codemirror/state';
import type { DocumentMode } from './DocumentToolbar';
import { formatByName } from '../../../core/protocol/files';
import { relocateWorkspacePath } from '../../workspace/contract';

type DocumentView = {
  mode?: DocumentMode;
  scroll?: { top: number; fraction?: number; mode?: DocumentMode };
  editor?: { state: EditorState };
  pendingHeading?: string;
  pendingLine?: number;
};

// 只编码分栏名，最后一个冒号之前保留完整的盘符、远程项目编号和文件名。
export const documentViewKey = (tabId: string, groupId: string) =>
  `${tabId}:${encodeURIComponent(groupId)}`;

export const useDocumentViews = create<{ views: Record<string, DocumentView> }>(() => ({
  views: {},
}));

export const rememberDocumentView = (key: string, changes: DocumentView) =>
  useDocumentViews.setState((state) => ({
    views: { ...state.views, [key]: { ...state.views[key], ...changes } },
  }));

export function revealDocumentLine(entryId: string, groupId: string, line: number) {
  const key = documentViewKey(`document:${entryId}`, groupId);
  const editing = useDocumentViews.getState().views[key]?.mode === 'source';
  rememberDocumentView(key, {
    pendingLine: line,
    pendingHeading: undefined,
    ...(!editing && formatByName(entryId) === 'markdown' ? { mode: 'source-preview' } : {}),
  });
}

export function documentScrollOf(key: string, scroller?: HTMLElement, mode?: DocumentMode) {
  const scroll = useDocumentViews.getState().views[key]?.scroll;
  if (!scroll) return 0;
  if (scroller && scroll.mode !== mode && scroll.fraction !== undefined)
    return scroll.fraction * (scroller.scrollHeight - scroller.clientHeight);
  return scroll.top;
}

/** 可滚动深度上的相对位置（0..1）。预览与编辑器高度不同，切换模式时按比例换算而不是复用像素。 */
export function scrollFractionOf(element: HTMLElement) {
  const depth = element.scrollHeight - element.clientHeight;
  return depth > 0 ? element.scrollTop / depth : 0;
}

export function updateDocumentViews(from: string, to: string | null) {
  useDocumentViews.setState((state) => {
    const views: Record<string, DocumentView> = {};
    for (const [key, view] of Object.entries(state.views)) {
      const split = key.lastIndexOf(':');
      const path = key.slice('document:'.length, split);
      if (to === null) {
        if (path !== from) views[key] = view;
      } else {
        const next = relocateWorkspacePath(path, from, to);
        views[`document:${next}${key.slice(split)}`] = view;
      }
    }
    return { views };
  });
}
