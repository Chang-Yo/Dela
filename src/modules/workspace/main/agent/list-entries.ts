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
  'List workspace entries and their resource references. Filter by name or use parentId for direct children.',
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
