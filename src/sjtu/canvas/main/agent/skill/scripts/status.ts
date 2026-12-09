import { z } from 'zod';
import { getCanvasState } from '../../../api';
import { tool } from '../../../../../../core/capabilities/domain-tools';
import { courseSummary } from './helpers';

export const getCanvasStatusTool = tool(
  'Read cached Canvas connection and sync status. The saved token is not checked online.',
  z.object({}).strict(),
  () => {
    const state = getCanvasState();
    const warnings: string[] = [];
    if (!state.connected) warnings.push('Connect Canvas in Settings.');
    else if (!state.syncedAt) warnings.push('Course list not synced. Run refresh_canvas_courses.');
    return {
      credentialSaved: state.connected,
      courseListSyncedAt: state.syncedAt,
      courses: state.courses.map(courseSummary),
      ...(warnings.length ? { warnings } : {}),
    };
  },
);
