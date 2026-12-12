// 文档的显示模式、阅读位置与 CodeMirror 快照仅在本次运行内保留，关闭文档时释放。
import { create } from 'zustand';
import type { EditorState } from '@codemirror/state';
import type { DocumentMode } from '../../../ui/document-toolbar';

export type EditorSession = { state: EditorState; scrollTop: number };

export const useDocumentViews = create<{
  modes: Record<string, DocumentMode>;
  pendingHeading?: { key: string; fragment: string };
  scrolls: Record<string, number>;
  fractions: Record<string, number>;
  editors: Map<string, EditorSession>;
}>(() => ({ modes: {}, scrolls: {}, fractions: {}, editors: new Map() }));

export const rememberDocumentMode = (viewKey: string, mode: DocumentMode) =>
  useDocumentViews.setState((state) => ({ modes: { ...state.modes, [viewKey]: mode } }));

export const rememberDocumentScroll = (scrollKey: string, top: number) =>
  useDocumentViews.setState((state) => ({ scrolls: { ...state.scrolls, [scrollKey]: top } }));

export const documentScrollOf = (scrollKey: string) =>
  useDocumentViews.getState().scrolls[scrollKey] ?? 0;

export const rememberDocumentFraction = (scrollKey: string, fraction: number) =>
  useDocumentViews.setState((state) => ({
    fractions: { ...state.fractions, [scrollKey]: fraction },
  }));

export const documentFractionOf = (scrollKey: string) =>
  useDocumentViews.getState().fractions[scrollKey] ?? 0;

/** 可滚动深度上的相对位置（0..1）。预览与编辑器高度不同，切换模式时按比例换算而不是复用像素。 */
export function scrollFractionOf(element: HTMLElement) {
  const depth = element.scrollHeight - element.clientHeight;
  return depth > 0 ? element.scrollTop / depth : 0;
}

export function forgetDocumentViews(entryId: string) {
  const prefix = `document:${entryId}:`;
  const keep = <T>(values: Record<string, T>) =>
    Object.fromEntries(Object.entries(values).filter(([key]) => !key.startsWith(prefix)));
  useDocumentViews.setState((state) => ({
    modes: keep(state.modes),
    pendingHeading: state.pendingHeading?.key.startsWith(prefix) ? undefined : state.pendingHeading,
    scrolls: keep(state.scrolls),
    fractions: keep(state.fractions),
    editors: new Map([...state.editors].filter(([key]) => !key.startsWith(prefix))),
  }));
}
