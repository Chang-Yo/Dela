import { lazy } from 'react';
import { CircleCheckBig } from 'lucide-react';
import { defineView } from '../../../app/module';
import { markTodoRead } from './client';

export { useTodoState } from './client';
export const TodoView = lazy(() =>
  import('./TodoView').then((module) => ({ default: module.TodoView })),
);

export const todoView = defineView({
  pages: {
    todo: {
      component: TodoView,
      open: ({ todoId }) => {
        if (todoId) markTodoRead(todoId);
      },
    },
  },
  notices: { todo: { label: 'TODO', icon: CircleCheckBig } },
});
