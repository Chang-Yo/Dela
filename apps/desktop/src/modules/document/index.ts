import { defineModule } from '../../../../../host/module';
import { implement } from '@dela-agent/platform/contract';
import { documentContract } from './contract';
import { readHighlights, updateHighlights } from './main/highlights';

export { classifyOfficeFile, officeZipMime } from './main/parse';

export { previewFileResponse, rangePlan } from './main/preview';

export function documentIpc(directory?: string) {
  return implement(documentContract, {
    highlights: (id) => readHighlights(id, directory),
    addHighlight: ({ documentId, highlight }) =>
      updateHighlights(
        documentId,
        (marks) => [...marks.filter((mark) => mark.id !== highlight.id), highlight],
        directory,
      ),
    removeHighlight: ({ documentId, id }) =>
      updateHighlights(documentId, (marks) => marks.filter((mark) => mark.id !== id), directory),
  });
}
export const documentModule = defineModule({ id: 'document', ipc: documentIpc() });
