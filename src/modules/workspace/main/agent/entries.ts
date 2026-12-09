import { z } from 'zod';
import {
  createWorkspaceEntry,
  inspectWorkspaceEntry,
  removeWorkspaceEntry,
  updateWorkspaceEntry,
} from '../api';
import { workspaceEntryIdSchema } from '../../contract';
import { name, tool, toolError } from '../../../../core/capabilities/domain-tools';

const entryId = workspaceEntryIdSchema.describe(
  'Entry ID or local absolute path. Remote files: <projectId>:<absolute-path>.',
);

export const createEntryTool = tool(
  'Create a file or folder locally or remotely; new projects are local only. parentId=null uses the local workspace root. Subpaths create missing folders; no extension is added. Existing files/folders are never overwritten.',
  z
    .object({
      parentId: entryId.nullable(),
      kind: z.enum(['project', 'folder', 'file']),
      name,
      text: z.string().max(2_000_000).optional(),
    })
    .strict(),
  async (input) => {
    const entry = await createWorkspaceEntry(input);
    return { ref: { type: 'workspace', id: entry.id }, entry };
  },
);

export const updateEntryTool = tool(
  'Rename or move an entry without overwriting. Remote files move within one project; remote project names are labels only. Folder/project conversion is local and leaves files in place.',
  z
    .object({
      id: entryId,
      name: name.optional(),
      parentId: entryId.nullable().optional(),
      kind: z.enum(['folder', 'project']).optional(),
    })
    .strict(),
  async ({ id, ...changes }) => {
    const update = await updateWorkspaceEntry(id, changes);
    return {
      ref: { type: 'workspace', id: update.id },
      ...(update.fromPath ? { fromPath: update.fromPath, toPath: update.toPath } : {}),
      entry: await inspectWorkspaceEntry(update.id),
    };
  },
);

export const removeEntryTool = tool(
  'Trash local files/folders or permanently delete remote ones. Removing a project deletes all its conversations, including archived ones, but keeps its files.',
  z.object({ id: entryId }).strict(),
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
