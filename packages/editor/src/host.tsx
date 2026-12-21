import { createContext, useContext } from 'react';
import type { createDocumentDrafts } from './drafts';

export interface EditorHost {
  drafts: ReturnType<typeof createDocumentDrafts>;
  onEdit?(entryId: string): void;
  openFile?(id: string): Promise<void>;
  openLocal?(id: string): Promise<void>;
  openDocument?(entryId: string): string | undefined;
  isRemote?(id: string): boolean;
  resolveDocumentLink?(input: { id: string; href: string }): Promise<string>;
  resolveImage?(entryId: string, src: string): string | null;
  saveImage?(entryId: string, file: File): Promise<string>;
  saveAsNewFile?(entryId: string, text: string): void;
  documentShortcut?(event: KeyboardEvent, groupId: string): string | null;
  documentShortcutKeys?(id: 'toggle-document-mode'): string[];
}

const Host = createContext<EditorHost | null>(null);
export const EditorProvider = Host.Provider;

export function useEditorHost() {
  const host = useContext(Host);
  if (!host) throw new Error('请在 EditorProvider 中使用编辑器');
  return host;
}
