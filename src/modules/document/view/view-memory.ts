// 文档的显示模式、阅读位置与 CodeMirror 快照仅在本次运行内保留，关闭文档时释放。
import { create } from 'zustand';
import type { EditorState } from '@codemirror/state';
import type { DocumentMode } from '../../../ui/document-toolbar';

export type EditorSession = { state: EditorState; scrollTop: number };

export const useDocumentViews = create<{
  modes: Record<string, DocumentMode>;
  scrolls: Record<string, number>;
  editors: Map<string, EditorSession>;
}>(() => ({ modes: {}, scrolls: {}, editors: new Map() }));

export const rememberDocumentMode = (viewKey: string, mode: DocumentMode) =>
  useDocumentViews.setState((state) => ({ modes: { ...state.modes, [viewKey]: mode } }));

export const rememberDocumentScroll = (scrollKey: string, top: number) =>
  useDocumentViews.setState((state) => ({ scrolls: { ...state.scrolls, [scrollKey]: top } }));

export const documentScrollOf = (scrollKey: string) =>
  useDocumentViews.getState().scrolls[scrollKey] ?? 0;

export function forgetDocumentViews(entryId: string) {
  const prefix = `document:${entryId}:`;
  const keep = <T>(values: Record<string, T>) =>
    Object.fromEntries(Object.entries(values).filter(([key]) => !key.startsWith(prefix)));
  useDocumentViews.setState((state) => ({
    modes: keep(state.modes),
    scrolls: keep(state.scrolls),
    editors: new Map([...state.editors].filter(([key]) => !key.startsWith(prefix))),
  }));
}
