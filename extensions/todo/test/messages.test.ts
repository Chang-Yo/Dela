import { expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase, openDatabase } from '@dela-agent/harness/database';
import { closeScriptDatabase } from '@dela-agent/platform/data/local';
import { hostPorts } from '@dela-agent/platform/ports';
import { provideTestHostPorts } from '@dela-agent/harness/testing';
import {
  markMessageRead,
  messagesModule,
  onNotificationArrival,
  readMessages,
} from '../../../src/modules/messages';
import { registerTaskSource, tasksModule, type SourceTask } from '../../../src/modules/tasks';
import { getTodoState, todoModule } from '..';
import { refreshTodos } from '../main/store';

it('仅加载待办时，新作业仍可触发自动化，消息共用待办的已读状态', async () => {
  provideTestHostPorts({ database: getDatabase });
  openDatabase([tasksModule, messagesModule, todoModule]);
  vi.stubEnv('DELA_USER_DATA', hostPorts().paths.userData());
  const incoming = vi.fn();
  const unsubscribe = onNotificationArrival(incoming);
  const tasks: SourceTask[] = [];
  try {
    registerTaskSource({
      id: 'course',
      label: '课程作业',
      owner: () => 'student',
      groups: async () => [{ id: '1', label: '示例课程' }],
      tasks: async () => tasks,
    });
    todoModule.register?.();
    await refreshTodos();
    tasks.push({
      externalId: 'report',
      title: '提交报告',
      status: 'open',
      time: null,
      createdAt: new Date().toISOString(),
      completedAt: null,
    });
    await refreshTodos();
    await refreshTodos();
    expect(getTodoState().items).toHaveLength(1);
    expect(hostPorts().broadcaster.send).toHaveBeenCalledWith('todo:state', getTodoState());
    const item = getTodoState().items[0]!;
    expect(incoming).toHaveBeenCalledTimes(1);
    const notification = readMessages().local[0]!;
    expect(notification).toMatchObject({ readAt: null, target: { page: 'todo', todoId: item.id } });
    expect(incoming.mock.calls[0]?.[0]).toMatchObject({ id: notification.id, source: 'todo' });
    await markMessageRead(notification.id);
    const marked = getTodoState().items[0]!;
    expect(marked.readAt).not.toBeNull();
    expect(readMessages().local[0]?.readAt).toEqual(marked.readAt);
    expect(marked.status).toBe('open');
  } finally {
    unsubscribe();
    vi.unstubAllEnvs();
    closeScriptDatabase();
    closeDatabase();
  }
});
