import { queryTodosTool } from './query';
import { removeTodoTool } from './remove';
import { saveTodoTool } from './save';
export const todoCommands = {
  query_todos: queryTodosTool,
  save_todo: saveTodoTool,
  remove_todo: removeTodoTool,
};
