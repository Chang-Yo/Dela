import { queryTodosTool } from './query';
import { removeTodoTool } from './remove';
import { saveTodoTool } from './save';
export const todoCommands = {
  todo_query: { label: '查询待办', ...queryTodosTool },
  todo_save: { label: '保存待办', ...saveTodoTool },
  todo_remove: { label: '删除待办', ...removeTodoTool },
};
