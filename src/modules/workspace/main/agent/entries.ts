import { z } from 'zod';
import {
  createWorkspaceEntry,
  getWorkspaceState,
  removeWorkspaceEntry,
  updateWorkspaceEntry,
} from '../api';
import { workspaceEntryIdSchema } from '../../contract';
import { name, tool, toolError } from '../../../../core/capabilities/domain-tools';

export const createEntryTool = tool(
  'Create a local project, folder, or file. Use parentId=null for the root. File and folder names can include subpaths. Names are used as given and existing entries are preserved.',
  z
    .object({
      parentId: workspaceEntryIdSchema.nullable(),
      kind: z.enum(['project', 'folder', 'file']),
      name,
      text: z.string().max(2_000_000).optional(),
    })
    .strict(),
  async (input) => {
    const entry = createWorkspaceEntry(input);
    return { ref: { type: 'workspace', id: entry.id }, entry };
  },
);

export const updateEntryTool = tool(
  'Rename, move, or convert an entry between folder and project. Conversion leaves the directory in place.',
  z
    .object({
      id: workspaceEntryIdSchema,
      name: name.optional(),
      parentId: workspaceEntryIdSchema.nullable().optional(),
      kind: z.enum(['folder', 'project']).optional(),
    })
    .strict(),
  async ({ id, ...changes }) => {
    const update = updateWorkspaceEntry(id, changes);
    return {
      ref: { type: 'workspace', id: update.id },
      ...(update.fromPath ? { fromPath: update.fromPath, toPath: update.toPath } : {}),
      entry: getWorkspaceState().entries.find((e) => e.id === update.id),
    };
  },
);

export const removeEntryTool = tool(
  'Trash a file or folder, or unlink a resource reference. Removing a project deletes all its conversations, including archived ones, and leaves its files on disk.',
  z.object({ id: workspaceEntryIdSchema }).strict(),
  async ({ id }) => {
    try {
      await removeWorkspaceEntry(id);
    } catch (error) {
      if (error instanceof Error && error.message.includes('不存在'))
        throw toolError('NOT_FOUND', 'Workspace entry not found.');
      throw error;
    }
    return { removed: true, ref: { type: 'workspace', id } };
  },
);
