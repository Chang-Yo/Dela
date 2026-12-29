import type { SearchProvider } from '../../search';
import { todoStatusLabel, todoTimeLabel } from '../contract';
import { searchTodoItems } from './store';

export const todoSearch: SearchProvider = {
  id: 'todo',
  label: 'TODO',
  icon: 'check',
  search(query, limit) {
    return searchTodoItems(query, limit).map((item) => ({
      id: item.id,
      title: item.title,
      subtitle: `${item.group?.label ?? '个人待办'} · ${todoStatusLabel(item)}${item.time ? ` · ${todoTimeLabel(item.time)}` : ''}`,
      target: { page: 'todo', todoId: item.id },
    }));
  },
};
