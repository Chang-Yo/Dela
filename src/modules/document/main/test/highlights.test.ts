import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import { readHighlights, updateHighlights } from '../highlights';
import type { PdfHighlight } from '../../contract';

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'dela-highlights-'));
  provideTestHostPorts({ paths: { storage: () => directory } });
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

it('stores annotations separately and keeps independent document records', () => {
  const pdf = join(directory, 'original.pdf');
  writeFileSync(pdf, 'original bytes');
  const mark: PdfHighlight = {
    id: crypto.randomUUID(),
    text: 'quote',
    tone: 'yellow',
    style: 'block',
    rects: [{ page: 2, x1: 1, y1: 2, x2: 3, y2: 4 }],
  };
  updateHighlights(pdf, () => [mark]);
  updateHighlights('another-document', () => [{ ...mark, text: 'other' }]);
  expect(readHighlights(pdf)).toEqual([mark]);
  updateHighlights(pdf, (marks) => marks.filter((item) => item.id !== mark.id));
  expect(readHighlights(pdf)).toEqual([]);
  expect(readHighlights('another-document')[0]?.text).toBe('other');
  expect(readFileSync(pdf, 'utf8')).toBe('original bytes');
});
