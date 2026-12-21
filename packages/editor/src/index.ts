import type { ComponentType } from 'react';
import { Toaster as Toasts } from '@dela-agent/ui/toast';
import { Lightbox as Images } from '@dela-agent/ui/lightbox';
export { TextDocument } from './TextDocument';
export { TextEditor } from './TextEditor';
export { MarkdownPreview } from './MarkdownPreview';
export {
  createDocumentDrafts,
  hasUnsavedText,
  type EditorDocument,
  type DocumentDraft,
} from './drafts';
export { EditorProvider, type EditorHost } from './host';
export { revealDocumentLine } from './view-memory';
export { useEditorSettings } from './editor-settings';
export const Toaster: ComponentType = Toasts;
export const Lightbox: ComponentType = Images;
