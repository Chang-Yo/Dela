import { registerBuiltinTool } from '../../../../core/capabilities/tools';
import { todoCommands } from './commands';

export function registerTodoTools() {
  for (const [name, definition] of Object.entries(todoCommands)) {
    registerBuiltinTool({ name, domain: 'todo', domainLabel: '待办', ...definition });
  }
}
