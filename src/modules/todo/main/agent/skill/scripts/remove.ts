import { z } from 'zod';
import { getTodoState, removeTodo } from '../../../store';
import { tool, toolError } from '../../../../../../core/capabilities/domain-tools';
import { slimTodo } from './slim';

export const removeTodoTool = tool(
  'Delete a personal task. Synced tasks cannot be deleted here.',
  z.object({ id: z.string().min(1).max(512) }).strict(),
  ({ id }) => {
    const target = getTodoState().items.find((item) => item.id === id);
    if (!target) throw toolError('NOT_FOUND', 'Task not found.');
    if (target.source !== 'personal')
      throw toolError('OPERATION_FAILED', 'Only personal tasks can be deleted here.');
    const state = removeTodo(id);
    return { removedId: id, ...state, items: state.items.map(slimTodo) };
  },
);
