import { localDatabase } from '@dela-agent/platform/data/local';
import { onExternalWrites } from '@dela-agent/platform/data/external-writes';
import { randomUUID } from 'node:crypto';
import { hostPorts } from '@dela-agent/platform/ports';
import { todoSaveSchema, type TodoItem, type TodoSaveInput, type TodoState } from '../contract';
import { taskSources as sources, type TaskSource } from '../../../src/modules/tasks';
import {
  markTasksRead,
  pendingTaskRows,
  removeLocalTask,
  saveLocalTask,
  syncState,
  syncTaskSource,
  taskItems,
  taskRows,
} from '../../../src/modules/tasks/runtime';

export interface TaskNotice {
  todoId: string;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
}

let noticeListener: ((notice: TaskNotice) => void) | null = null;
let publishToDesktop: ((state: TodoState) => void) | undefined;
let activeRefresh: Promise<TodoState> | null = null;
/** 本进程已弹过桌面通知的条目；启动前产生的通知只留在通知列表里，不补弹。 */
const announced = new Set<string>();
const announceSince = new Date().toISOString();

export function onTaskNotice(listener: (notice: TaskNotice) => void): void {
  noticeListener = listener;
}

export function registerTodoPublisher(publish: (state: TodoState) => void): void {
  publishToDesktop = publish;
}

function owners(): string[] {
  return ['local', ...activeSources().flatMap((source) => source.owner ?? [])];
}

type ActiveSource = Pick<TaskSource, 'id' | 'label' | 'openLabel'> & { owner: string | null };

function activeSources(): ActiveSource[] {
  // 隔离配置的桌面也会设置 DELA_USER_DATA。只有未接入桌面的脚本才读来源快照。
  if (publishToDesktop || !process.env.DELA_USER_DATA)
    return [...sources.values()].map(({ id, label, openLabel, owner }) => ({
      id,
      label,
      openLabel,
      owner: owner(),
    }));
  const row = localDatabase()
    .prepare('SELECT value FROM workspace_settings WHERE key=?')
    .get('todo-active-sources') as { value: string } | undefined;
  return row ? JSON.parse(row.value) : [];
}

export function getTodoState(): TodoState {
  return {
    items: taskItems(owners()),
    sources: activeSources().map((source) => {
      const owner = source.owner;
      const sync = owner ? syncState(source, owner) : null;
      return {
        id: source.id,
        label: source.label,
        openLabel: source.openLabel,
        connected: owner !== null,
        syncedAt: sync?.syncedAt ?? null,
        error: sync?.error ?? null,
      };
    }),
    syncing: activeRefresh !== null,
  };
}

export function publishTodoState(): TodoState {
  if (publishToDesktop) {
    hostPorts()
      .database()
      .prepare('INSERT OR REPLACE INTO workspace_settings(key, value) VALUES (?, ?)')
      .run(
        'todo-active-sources',
        JSON.stringify(activeSources().filter((source) => sources.get(source.id)?.agent !== false)),
      );
  }
  const state = getTodoState();
  publishToDesktop?.(state);
  return state;
}

export function saveTodo(input: TodoSaveInput): TodoState {
  const value = todoSaveSchema.parse(input);
  const existing = value.id ? taskRows(['local']).find((row) => row.id === value.id) : undefined;
  if (value.id && !existing) throw new Error('待办不存在，外部来源的条目只能通过同步更新');
  const old = existing ? (JSON.parse(existing.data) as TodoItem) : undefined;
  const now = new Date().toISOString();
  const status =
    value.completed === undefined ? (old?.status ?? 'open') : value.completed ? 'done' : 'open';
  const item: TodoItem = {
    id: value.id ?? randomUUID(),
    source: 'personal',
    title: value.title,
    notes: value.notes ?? old?.notes ?? '',
    time: value.time === undefined ? (old?.time ?? null) : value.time,
    status,
    completedAt: status === 'done' ? (old?.completedAt ?? now) : null,
    color: value.color ?? old?.color,
    createdAt: old?.createdAt ?? now,
    readAt: now,
  };
  saveLocalTask(item);
  return publishTodoState();
}

export function removeTodo(id: string): TodoState {
  removeLocalTask(id);
  return publishTodoState();
}

export function markTodoRead(id: string | null): TodoState {
  markTasksRead(owners(), id);
  return publishTodoState();
}

export function todoNotifications(): TaskNotice[] {
  return taskRows(owners()).flatMap((row) => {
    const item = JSON.parse(row.data) as TodoItem;
    const source = sources.get(item.source);
    if (row.notice_at === null || !source) return [];
    return [newTaskNotice(item, source, row.notice_at, row.read_at)];
  });
}

// 独立脚本只写 notice_at。主进程只补弹启动后产生、尚未弹过且未读的通知。
export function announceExternalNotices(): void {
  if (!noticeListener) return;
  for (const row of pendingTaskRows(owners(), announceSince)) {
    const item = JSON.parse(row.data) as TodoItem;
    const source = sources.get(item.source);
    if (!source || announced.has(item.id)) continue;
    announced.add(item.id);
    noticeListener(newTaskNotice(item, source, row.notice_at, null));
  }
}

/** 技能脚本在独立进程里改待办或同步作业：补弹它们产生的通知，再把最新状态推给界面。 */
export function watchExternalTodoWrites(): () => void {
  return onExternalWrites(() => {
    announceExternalNotices();
    publishTodoState();
  });
}

function newTaskNotice(
  item: TodoItem,
  source: TaskSource,
  createdAt: string,
  readAt: string | null,
): TaskNotice {
  const body = item.group ? `${source.label} · ${item.group.label}` : source.label;
  return { todoId: item.id, title: item.title, body, createdAt, readAt };
}

export function refreshTodos(): Promise<TodoState> {
  if (activeRefresh) return activeRefresh;
  activeRefresh = (async () => {
    for (const source of sources.values()) {
      await syncTaskSource(source, (item, createdAt) => {
        announced.add(item.id);
        noticeListener?.(newTaskNotice(item, source, createdAt, null));
      });
    }
  })().then(
    () => {
      activeRefresh = null;
      return publishTodoState();
    },
    (error: unknown) => {
      activeRefresh = null;
      publishTodoState();
      throw error;
    },
  );
  publishTodoState();
  return activeRefresh;
}
