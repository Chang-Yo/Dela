import { defineModule } from '../../src/app/module';
import { registerBuiltinSkill } from '@dela-agent/harness/skills';
import { emit } from '@dela-agent/platform/ports';
import { implement } from '@dela-agent/platform/contract';
import { registerSearchProvider } from '../../src/modules/search';
import { onTaskSourceChange } from '../../src/modules/tasks';
import {
  publishNotificationState,
  registerNoticeSource,
  systemNotifyItem,
} from '../../src/modules/messages';
import type { NotificationItem } from '../../src/modules/messages/contract';
import { todoContract, todoSyncedAt, todoSyncError } from './contract';
import { todoSkill } from './main/agent';
import { todoSearch } from './main/search';
import {
  getTodoState,
  markTodoRead,
  onTaskNotice,
  registerTodoPublisher,
  publishTodoState,
  refreshTodos,
  removeTodo,
  saveTodo,
  todoNotifications,
  watchExternalTodoWrites,
  type TaskNotice,
} from './main/store';

export { getTodoState, publishTodoState } from './main/store';

const REFRESH_MS = 15 * 60_000;

function syncInBackground() {
  void refreshTodos().catch((error: unknown) => console.error('TODO sync failed', error));
}

function todoItem(notice: TaskNotice): NotificationItem {
  return {
    id: `todo:${notice.todoId}`,
    source: 'todo',
    category: null,
    count: 1,
    title: notice.title,
    body: notice.body,
    createdAt: notice.createdAt,
    readAt: notice.readAt,
    target: { page: 'todo', todoId: notice.todoId },
    group: null,
  };
}

export const todoModule = defineModule({
  id: 'todo-extension',
  ipc: implement(todoContract, {
    state: getTodoState,
    refresh: refreshTodos,
    save: saveTodo,
    remove: removeTodo,
    markRead: markTodoRead,
  }),
  register() {
    registerBuiltinSkill(todoSkill);
    registerSearchProvider(todoSearch);
    onTaskSourceChange((connected) => {
      publishTodoState();
      if (connected) syncInBackground();
    });
    registerNoticeSource({
      id: 'todo',
      account: () => 'local',
      refresh: async () => {},
      link: ({ todoId }) =>
        typeof todoId === 'string' ? { target: { page: 'todo', todoId } } : null,
      markRead(id) {
        markTodoRead(id.slice('todo:'.length));
      },
      async markAllRead() {
        markTodoRead(null);
      },
      local() {
        const state = getTodoState();
        return {
          items: todoNotifications().map(todoItem),
          lastSuccessAt: todoSyncedAt(state),
          error: todoSyncError(state),
        };
      },
    });
    onTaskNotice(({ todoId, title, body }) =>
      systemNotifyItem({ id: `todo:${todoId}`, source: 'todo', title, href: { todoId } }, body, ''),
    );
    registerTodoPublisher((state) => {
      emit(todoContract, 'state', state);
      publishNotificationState();
    });
  },
  start() {
    syncInBackground();
    const timer = setInterval(syncInBackground, REFRESH_MS);
    const stopWatching = watchExternalTodoWrites();
    return () => {
      clearInterval(timer);
      stopWatching();
    };
  },
});

export default todoModule;
