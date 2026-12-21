// 文档显示与编辑的统一入口；草稿跟随打开的标签，编辑器与 Markdown 渲染供其他模块复用。
export { DocumentTab, type DocumentPreviewBranch } from './DocumentTab';
export { parseDocumentTabId, type DocumentTarget } from './tab-id';
export {
  ContentLoaderProvider,
  useContentLoader,
  type ContentLoader,
  type LoadedDocument,
} from './loader';
export { revealDocumentLine } from '@dela-agent/editor/view-memory';
export { useEditorSettings } from '@dela-agent/editor/editor-settings';
export { mermaidConfig, renderMermaid } from '@dela-agent/markdown/mermaid';
export { codeHighlightStyle, markdownHighlightStyle } from '@dela-agent/markdown/syntax-highlight';
export { Markdown, codeBlockStyles } from '@dela-agent/markdown';
export { MarkdownPreview } from '@dela-agent/editor/MarkdownPreview';
export { TextEditor } from '@dela-agent/editor/TextEditor';
export { hasUnsavedText, useDocumentDrafts } from './drafts';
export { MomentActions } from './MomentActions';

export { StandalonePreview } from './StandalonePreview';
