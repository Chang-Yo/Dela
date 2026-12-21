import { createDocumentDrafts } from '@dela/editor/drafts';
import { workspaceClient } from '../../workspace/view';
import { useMomentSelection } from './moments';

export { hasUnsavedText, type DocumentDraft } from '@dela/editor/drafts';

export const useDocumentDrafts = createDocumentDrafts({
  read: (id) => workspaceClient.read(id),
  saveNote: (input) => workspaceClient.saveNote(input),
  onRelocate: (from, to) => useMomentSelection.getState().relocate(from, to),
});
