import { z } from 'zod';
import { getTaskSourceState, syncTaskSource } from '../../../../../../modules/todo/runtime';
import { tool } from '../../../../../../core/capabilities/domain-tools';
import { canvasTaskSource } from '../../../todo-source';
import { requireCanvasConfigured } from './helpers';

export const refreshAssignmentsTool = tool(
  'Refresh Canvas assignments in the shared local task cache.',
  z.object({}).strict(),
  async () => {
    requireCanvasConfigured();
    await syncTaskSource(canvasTaskSource);
    const { syncedAt, error, items } = getTaskSourceState(canvasTaskSource);
    return { syncedAt, error, total: items.length };
  },
);
