import { saveTodo } from '../../../store';
import { todoSaveSchema } from '../../../../contract';
import { tool, toolError } from '../../../../../../core/capabilities/domain-tools';
import { slimTodo } from './slim';

export const saveTodoTool = tool(
  'Create a personal task or update it by id. Use due for a deadline, span for times within one day, allDay for inclusive date ranges, or null for no schedule. Use UTC ISO 8601 for times.',
  todoSaveSchema,
  (input) => {
    try {
      const state = saveTodo(input);
      return { ...state, items: state.items.map(slimTodo) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('待办不存在')) throw toolError('NOT_FOUND', 'Task not found.');
      throw error;
    }
  },
);
