import type { CommandDomain } from '../../../../core/capabilities/commands';
import skill from './skill/SKILL.md?raw';
import { queryTodosTool } from './query';
import { refreshTodosTool } from './refresh';
import { removeTodoTool } from './remove';
import { saveTodoTool } from './save';

export const todoDomain = {
  name: 'todo',
  description: 'Manage tasks and schedules.',
  skill: {
    name: 'todo',
    settingsDescription:
      '待办与日程：查询、创建、完成个人待办与个人安排，查看外部来源（如 Canvas 作业）同步来的条目',
    files: [{ path: 'SKILL.md', content: skill }],
  },
  commands: {
    query_todos: queryTodosTool,
    save_todo: saveTodoTool,
    remove_todo: removeTodoTool,
    refresh_todos: refreshTodosTool,
  },
} satisfies CommandDomain;
