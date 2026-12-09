import { z } from 'zod';
import { exportCanvasSource } from '../resources';
import { workspaceEntryIdSchema } from '../../../../modules/workspace/contract';
import { name, tool, toolError } from '../../../../core/capabilities/domain-tools';

export const linkCanvasSourceTool = tool(
  'Copy Canvas files or export pages as Markdown to a local project or folder. Pass the search result ref.id as sourceId. Existing files are preserved.',
  z
    .object({ parentId: workspaceEntryIdSchema, sourceId: z.string().min(1).max(512), name })
    .strict(),
  async (input) => {
    try {
      const entry = await exportCanvasSource(input.sourceId, input.parentId, input.name);
      return { ref: { type: 'workspace', id: entry.id }, entry };
    } catch (error) {
      if (error instanceof Error && error.message.includes('资料不存在'))
        throw toolError('NOT_FOUND', 'Canvas resource not found.');
      throw error;
    }
  },
);
