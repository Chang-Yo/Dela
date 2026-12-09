import { z } from 'zod';
import { getWorkspaceState } from '../api';
import { workspaceEntryIdSchema } from '../../contract';
import {
  limit,
  match,
  offset,
  page,
  query,
  tool,
} from '../../../../core/capabilities/domain-tools';

export const listWorkspaceEntriesTool = tool(
  'List local entries and registered projects. Filter by name or parentId for direct children. Remote files are not listed.',
  z
    .object({ query, parentId: workspaceEntryIdSchema.nullable().optional(), offset, limit })
    .strict(),
  async ({ query, parentId, offset, limit }) =>
    page(
      getWorkspaceState()
        .entries.filter(
          (item) =>
            (parentId === undefined || item.parentId === parentId) && match(item.name, query),
        )
        .map((item) => ({ ...item, ref: { type: 'workspace', id: item.id } })),
      offset,
      limit,
    ),
);
