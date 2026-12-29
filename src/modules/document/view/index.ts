// 文档显示与编辑的统一入口；草稿跟随打开的标签，编辑器与 Markdown 渲染供其他模块复用。
import { lazy } from 'react';

export type { DocumentPreviewBranch } from './DocumentTab';
export const DocumentTab = lazy(() =>
  import('./DocumentTab').then((module) => ({ default: module.DocumentTab })),
);
export { parseDocumentTabId, type DocumentTarget } from './tab-id';
export {
  ContentLoaderProvider,
  useContentLoader,
  type ContentLoader,
  type LoadedDocument,
} from './loader';
export { revealDocumentLine } from './view-memory';
export { useEditorSettings } from './editor-settings';
export { mermaidConfig, renderMermaid } from './mermaid';
export { codeHighlightStyle, markdownHighlightStyle } from './syntax-highlight';
export { Markdown, codeBlockStyles } from './markdown';
export const MarkdownPreview = lazy(() =>
  import('./MarkdownPreview').then((module) => ({ default: module.MarkdownPreview })),
);
export const TextEditor = lazy(() =>
  import('./TextEditor').then((module) => ({ default: module.TextEditor })),
);
export { hasUnsavedText, useDocumentDrafts } from './drafts';
export { MomentActions } from './MomentActions';
