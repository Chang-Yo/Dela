import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostPorts } from '@dela/platform/ports';
import { pdfHighlightSchema, type PdfHighlight } from '../contract';

function highlightPath(documentId: string) {
  return join(
    hostPorts().paths.storage(),
    'document-highlights',
    `${createHash('sha256').update(documentId).digest('hex')}.json`,
  );
}

export function readHighlights(documentId: string): PdfHighlight[] {
  const path = highlightPath(documentId);
  return existsSync(path)
    ? pdfHighlightSchema.array().parse(JSON.parse(readFileSync(path, 'utf8')))
    : [];
}

export function updateHighlights(
  documentId: string,
  update: (marks: PdfHighlight[]) => PdfHighlight[],
) {
  const marks = update(readHighlights(documentId));
  const path = highlightPath(documentId);
  mkdirSync(join(hostPorts().paths.storage(), 'document-highlights'), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(marks));
  renameSync(`${path}.tmp`, path);
  return marks;
}
