import { z } from 'zod';
import { getTodoState, todoInRange } from '../../../../modules/todo';
import {
  coverage,
  freshness,
  limit,
  offset,
  page,
  tool,
} from '../../../../core/capabilities/domain-tools';
import { canvasTaskSource } from '../todo-source';
import { requireCanvasConfigured } from './helpers';

export const queryAssignmentsTool = tool(
  'List cached Canvas assignment deadlines and submission states. Filter by course or time range. Run refresh_todos to update the cache.',
  z
    .object({
      courseId: z.number().int().positive().optional(),
      startAt: z.string().datetime().optional(),
      endAt: z.string().datetime().optional(),
      completed: z.boolean().optional(),
      offset,
      limit,
    })
    .strict(),
  ({ courseId, startAt, endAt, completed, offset, limit }) => {
    requireCanvasConfigured();
    const state = getTodoState();
    const source = state.sources.find((item) => item.id === canvasTaskSource.id);
    const items = state.items.flatMap(({ bodyHtml: _omit, ...item }) =>
      item.source === canvasTaskSource.id &&
      (courseId === undefined || item.group?.id === String(courseId)) &&
      todoInRange(item.time, startAt, endAt) &&
      (completed === undefined || item.status === (completed ? 'done' : 'open'))
        ? [item]
        : [],
    );
    return {
      ...page(items, offset, limit),
      freshness: freshness('cached', source?.syncedAt ?? undefined),
      coverage: coverage(
        'cached_assignments',
        !source?.error,
        source?.error ? [`Sync failed: ${source.error}`] : undefined,
      ),
    };
  },
);
