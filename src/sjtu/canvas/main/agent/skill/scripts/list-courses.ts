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
  toolError,
} from '../../../../../../core/capabilities/domain-tools';
import { courseSummary, requireCanvasConfigured } from './helpers';

export const listCanvasCoursesTool = tool(
  'List cached Canvas courses. Search by name, code, or term. Set includeArchived to include archived courses.',
  z
    .object({
      query,
      includeArchived: z.boolean().default(false),
      offset,
      limit,
    })
    .strict(),
  ({ query, includeArchived, offset, limit }) => {
    const state = getCanvasState();
    requireCanvasConfigured(state);
    if (!state.syncedAt)
      throw toolError('NOT_FOUND', 'Course list not synced. Run refresh_canvas_courses.');
    const courses = state.courses.filter(
      (course) =>
        (includeArchived || !course.archived) &&
        match(`${course.name} ${course.code} ${course.term}`, query),
    );
    return {
      ...page(courses.map(courseSummary), offset, limit),
      freshness: freshness('cached', state.syncedAt),
      coverage: coverage('cached_courses', true),
    };
  },
);
