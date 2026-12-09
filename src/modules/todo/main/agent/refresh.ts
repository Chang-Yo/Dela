import { z } from 'zod';
import { getTodoState, refreshTodos } from '../store';
import { todoSyncedAt, todoSyncError } from '../../contract';
import { coverage, freshness, tool, toolError } from '../../../../core/capabilities/domain-tools';
import { slimTodo } from './slim';

export const refreshTodosTool = tool(
  'Sync tasks from connected sources. New items in previously synced groups can trigger desktop notifications.',
  z.object({}).strict(),
  async () => {
    if (!getTodoState().sources.some((source) => source.connected))
      throw toolError('NOT_CONFIGURED', 'Connect a task source in Settings.');
    const result = await refreshTodos();
    const error = todoSyncError(result);
    return {
      ...result,
      items: result.items.map(slimTodo),
      freshness: freshness('cached', todoSyncedAt(result) ?? undefined),
      coverage: coverage(
        'cached_sources',
        !error,
        error ? [`Partial sync failure: ${error}`] : undefined,
      ),
    };
  },
);
