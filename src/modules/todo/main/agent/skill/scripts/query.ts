import { z } from 'zod';
import { getTodoState } from '../../../store';
import { todoInRange, todoSyncedAt } from '../../../../contract';
import {
  coverage,
  freshness,
  limit,
  match,
  offset,
  page,
  query,
  tool,
} from '../../../../../../core/capabilities/domain-tools';
import { slimTodo } from './slim';

export const queryTodosTool = tool(
  'List personal and synced tasks. Filter by text, status, or time. startAt and endAt use UTC ISO 8601 and match overlapping timed items. Unknown status matches neither open nor done.',
  z
    .object({
      query,
      completed: z.boolean().optional(),
      startAt: z.string().datetime().optional(),
      endAt: z.string().datetime().optional(),
      offset,
      limit,
    })
    .strict(),
  ({ query, completed, startAt, endAt, offset, limit }) => {
    const state = getTodoState();
    const items = state.items.filter(
      (item) =>
        match(`${item.title} ${item.notes} ${item.group?.label ?? ''}`, query) &&
        (completed === undefined || item.status === (completed ? 'done' : 'open')) &&
        todoInRange(item.time, startAt, endAt),
    );
    const warnings = state.sources.flatMap((source) =>
      !source.connected
        ? [`${source.label} is disconnected.`]
        : source.error
          ? [`${source.label} sync failed: ${source.error}`]
          : [],
    );
    return {
      ...page(items.map(slimTodo), offset, limit),
      freshness: freshness('cached', todoSyncedAt(state) ?? undefined),
      coverage: coverage('todos_and_cached_sources', warnings.length === 0, warnings),
    };
  },
);
