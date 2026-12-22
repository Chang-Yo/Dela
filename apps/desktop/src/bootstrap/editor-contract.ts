import { z } from 'zod';
import { defineContract } from '@dela-agent/platform/contract';
import type { FileFormat } from '@dela-agent/platform/protocol/files';
import type { DocumentContent } from '@dela-agent/platform/protocol/workbench';

export interface EditorFile {
  id: string;
  title: string;
  path: string;
  format: FileFormat;
}
const id = z.uuid();
export const editorContract = defineContract('editor', {
  choose: { input: z.enum(['open', 'create']), output: z.custom<EditorFile[]>() },
  read: { input: id, output: z.custom<DocumentContent>() },
  save: { input: z.object({ id, revision: z.string(), text: z.string() }), output: z.string() },
});
