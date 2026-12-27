import { z } from 'zod';
import { getCanvasState } from '../../../api';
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
import { requireCanvasConfigured } from './helpers';

export const searchCanvasSourcesTool = tool(
  'Search cached Canvas titles. Pass the returned ref directly to read_resource for pages or read_document for PDF and Office files if available. Check courses for failed syncs.',
  z
    .object({
      query,
      courseId: z.number().int().positive().optional(),
      kind: z.enum(['file', 'assignment', 'page', 'discussion', 'link']).optional(),
      offset,
      limit,
    })
    .strict(),
  ({ query, courseId, kind, offset, limit }) => {
    const state = getCanvasState();
    requireCanvasConfigured(state);
    const unique = new Map(
      state.items
        .filter(
          (item) =>
            item.sourceId &&
            (courseId === undefined || item.courseId === courseId) &&
            (!kind || item.kind === kind) &&
            match(item.name, query),
        )
        .map((item) => [
          item.sourceId!,
          {
            ref: { type: 'canvas' as const, id: item.sourceId! },
            title: item.name,
            courseId: item.courseId,
            kind: item.kind,
            dueAt: item.dueAt ?? null,
          },
        ]),
    );
    return {
      ...page([...unique.values()], offset, limit),
      freshness: freshness('cached', state.syncedAt),
      coverage: coverage('cached_titles', true),
      courses: state.courses
        .filter((course) => courseId === undefined || course.id === courseId)
        .map((course) => ({
          id: course.id,
          name: course.name,
          contentSyncedAt: course.syncedAt,
          error: course.error,
          archived: course.archived ?? false,
        })),
    };
  },
);
