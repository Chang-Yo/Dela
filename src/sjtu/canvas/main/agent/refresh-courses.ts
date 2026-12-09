import { z } from 'zod';
import { publishCanvasState } from '../actions';
import { syncCanvasCourses } from '../api';
import { freshness, tool } from '../../../../core/capabilities/domain-tools';
import { courseSummary, requireCanvasConfigured, withCanvasErrors } from './helpers';

export const refreshCanvasCoursesTool = tool(
  'Sync the Canvas course list. Use refresh_canvas_course for course content.',
  z.object({}).strict(),
  async () => {
    requireCanvasConfigured();
    const state = await withCanvasErrors(() => syncCanvasCourses());
    publishCanvasState();
    return {
      courseListSyncedAt: state.syncedAt,
      courses: state.courses.map(courseSummary),
      freshness: freshness('cached', state.syncedAt),
    };
  },
);
