import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostPorts } from '@dela-agent/platform/ports';
import { pdfHighlightSchema, type PdfHighlight } from '../contract';

function highlightPath(documentId: string, directory: string) {
  return join(
    directory,
    'document-highlights',
    `${createHash('sha256').update(documentId).digest('hex')}.json`,
  );
}

export function readHighlights(
  documentId: string,
  directory = hostPorts().paths.storage(),
): PdfHighlight[] {
  const path = highlightPath(documentId, directory);
  return existsSync(path)
    ? pdfHighlightSchema.array().parse(JSON.parse(readFileSync(path, 'utf8')))
    : [];
}

export function updateHighlights(
  documentId: string,
  update: (marks: PdfHighlight[]) => PdfHighlight[],
  directory = hostPorts().paths.storage(),
) {
  const marks = update(readHighlights(documentId, directory));
  const path = highlightPath(documentId, directory);
  mkdirSync(join(directory, 'document-highlights'), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(marks));
  renameSync(`${path}.tmp`, path);
  return marks;
}
