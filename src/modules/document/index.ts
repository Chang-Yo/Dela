import { defineModule } from '../../app/module';
import { implement } from '../../core/protocol/contract';
import { documentContract } from './contract';
import { readHighlights, updateHighlights } from './main/highlights';

export { classifyOfficeFile, officeZipMime } from './main/parse';

export const documentModule = defineModule({
  id: 'document',
  ipc: implement(documentContract, {
    highlights: readHighlights,
    addHighlight: ({ documentId, highlight }) =>
      updateHighlights(documentId, (marks) => [
        ...marks.filter((mark) => mark.id !== highlight.id),
        highlight,
      ]),
    removeHighlight: ({ documentId, id }) =>
      updateHighlights(documentId, (marks) => marks.filter((mark) => mark.id !== id)),
  }),
});
