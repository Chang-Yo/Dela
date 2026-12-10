import { isAbsolute } from 'node:path';
import { stat } from 'node:fs/promises';
import { z } from 'zod';
import { exportCanvasSourceToDirectory } from '../../../export';
import { name, tool, toolError } from '../../../../../../core/capabilities/domain-tools';

export const linkCanvasSourceTool = tool(
  'Copy Canvas files or export pages as Markdown to a local project or folder. Pass the search result ref.id as sourceId. Existing files are preserved.',
  z.object({ directory: z.string().min(1), sourceId: z.string().min(1).max(512), name }).strict(),
  async (input) => {
    try {
      if (!isAbsolute(input.directory) || !(await stat(input.directory)).isDirectory())
        throw new Error('Use an existing absolute local directory.');
      const path = await exportCanvasSourceToDirectory(input.sourceId, input.directory, input.name);
      return { ref: { type: 'workspace', id: path }, path };
    } catch (error) {
      if (error instanceof Error && error.message.includes('资料不存在'))
        throw toolError('NOT_FOUND', 'Canvas resource not found.');
      throw error;
    }
  },
);
