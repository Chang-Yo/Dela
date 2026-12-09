import { z } from 'zod';
import { publishCanvasState } from '../actions';
import { syncCanvasCourse } from '../api';
import { freshness, tool, toolError } from '../../../../core/capabilities/domain-tools';
import { canvasSyncBranches, requireCanvasConfigured, withCanvasErrors } from './helpers';

/** 从 course.error（branch() 以「标签：消息」逐行拼接）解析各分支的错误。 */
function branchErrors(error: string | null) {
  const lines = error ? error.split('\n') : [];
  return new Map(
    canvasSyncBranches.map(({ key, label }) => {
      const line = lines.find((item) => item.startsWith(`${label}：`));
      return [key, line ? (line.slice(label.length + 1) as string) : null];
    }),
  );
}

export const refreshCanvasCourseTool = tool(
  'Sync a Canvas course by ID from list_canvas_courses. Check branches for partial failures. Failed sections keep their cached data.',
  z.object({ courseId: z.number().int().positive() }).strict(),
  async ({ courseId }) => {
    requireCanvasConfigured();
    const state = await withCanvasErrors(() => syncCanvasCourse(courseId));
    publishCanvasState();
    const course = state.courses.find((item) => item.id === courseId);
    if (!course) throw toolError('NOT_FOUND', 'Course not found. Run refresh_canvas_courses.');
    const errors = branchErrors(course.error);
    return {
      courseId: course.id,
      name: course.name,
      contentSyncedAt: course.syncedAt,
      branches: canvasSyncBranches.map(({ key, label }) => ({
        key,
        label,
        ok: errors.get(key) === null,
        error: errors.get(key),
      })),
      complete: !course.error,
      ...(course.error ? { warnings: [course.error] } : {}),
      freshness: freshness('cached', course.syncedAt),
    };
  },
);
