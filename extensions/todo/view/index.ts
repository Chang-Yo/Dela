import { CircleCheckBig } from 'lucide-react';
import { defineView } from '../../../src/app/module';
import { markTodoRead, TodoBadge, TodoView } from './TodoView';

export { TodoView, useTodoState } from './TodoView';

export const todoView = defineView({
  pages: {
    todo: {
      component: TodoView,
      nav: { label: '待办', icon: CircleCheckBig, Badge: TodoBadge },
      open: ({ todoId }) => {
        if (todoId) markTodoRead(todoId);
      },
    },
  },
  notices: { todo: { label: 'TODO', icon: CircleCheckBig } },
});
