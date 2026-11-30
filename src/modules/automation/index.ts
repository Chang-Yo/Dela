import { randomUUID } from 'node:crypto';
import { defineModule } from '../../app/module';
import { emit, hostPorts } from '../../core/ports';
import { errorMessage, implement } from '../../core/protocol/contract';
import { askSession } from '../../core/agent/session/run';
import { insertSession, preloadPi, storeModel, storeTitle } from '../../core/agent/session/store';
import {
  type StoredNotice,
  onNotificationArrival,
  publishNotificationState,
  registerNoticeSource,
  systemNotifyItem,
  upsertNotification,
} from '../notifications';
import {
  automationContract,
  type AutomationRun,
  type AutomationTask,
  type TaskSettings,
} from './contract';
import { nextOccurrence } from './main/schedule';

const db = () => hostPorts().database();
function tasks(dueAt?: number): AutomationTask[] {
  const rows = (
    dueAt === undefined
      ? db().prepare('SELECT * FROM automation_tasks ORDER BY rowid DESC').all()
      : db().prepare('SELECT * FROM automation_tasks WHERE enabled=1 AND nextAt<=?').all(dueAt)
  ) as {
    id: string;
    settings: string;
    enabled: number;
    nextAt: number | null;
  }[];
  return rows.map(({ id, settings, enabled, nextAt }) => ({
    ...(JSON.parse(settings) as TaskSettings),
    id,
    enabled: Boolean(enabled),
    nextAt,
  }));
}
function state() {
  const runs = db()
    .prepare('SELECT * FROM automation_runs ORDER BY startedAt DESC')
    .all() as AutomationRun[];
  return { tasks: tasks(), runs };
}
function publish() {
  const value = state();
  emit(automationContract, 'state', value);
  return value;
}
function taskById(id: string) {
  const task = tasks().find((item) => item.id === id);
  if (!task) throw new Error('任务不存在');
  return task;
}
function startRun(task: AutomationTask, notice?: StoredNotice, body?: string) {
  const id = randomUUID();
  const sessionId = insertSession(null, 'automation-sessions');
  storeModel(sessionId, task.providerId, task.model, task.effort);
  storeTitle(sessionId, task.name);
  db()
    .prepare("INSERT INTO automation_runs VALUES (?, ?, ?, ?, 'running', NULL)")
    .run(id, task.id, sessionId, Date.now());
  async function execute() {
    let status: AutomationRun['status'] = 'completed';
    let error: string | null = null;
    try {
      await preloadPi();
      await askSession(
        sessionId,
        {
          text: task.prompt,
          materials: notice
            ? [
                {
                  label: '触发通知',
                  title: notice.title,
                  description: body,
                  reference: JSON.stringify({ source: notice.source, target: notice.href }),
                },
              ]
            : undefined,
          attachments: [],
          context: [],
          comments: [],
        },
        (result) => {
          status = result;
        },
      );
    } catch (cause) {
      status = 'failed';
      error = errorMessage(cause);
    }
    db().prepare('UPDATE automation_runs SET status=?, error=? WHERE id=?').run(status, error, id);
    publish();
    const href = { sessionId };
    const title =
      task.name +
      (status === 'completed' ? ' · 已完成' : status === 'failed' ? ' · 失败' : ' · 已停止');
    const notificationId = 'automation:' + id;
    if (task.notify) {
      upsertNotification(
        'automation',
        'local',
        notificationId,
        title,
        error ?? '',
        new Date().toISOString(),
        href,
      );
      publishNotificationState();
    }
    if (task.push) systemNotifyItem({ id: notificationId, source: 'automation', title, href });
  }
  void execute().catch((cause: unknown) => console.error('自动化运行失败', cause));
  return publish();
}

export const automationModule = defineModule({
  id: 'automation',
  schema: {
    tables: [
      'CREATE TABLE IF NOT EXISTS automation_tasks (id TEXT PRIMARY KEY, settings TEXT NOT NULL, enabled INTEGER NOT NULL, nextAt INTEGER)',
      'CREATE TABLE IF NOT EXISTS automation_runs (id TEXT PRIMARY KEY, taskId TEXT NOT NULL REFERENCES automation_tasks(id) ON DELETE CASCADE, sessionId TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, startedAt INTEGER NOT NULL, status TEXT NOT NULL, error TEXT)',
    ],
    migrations: {},
  },
  ipc: implement(automationContract, {
    state,
    save: ({ id, settings }) => {
      const enabled = id ? taskById(id).enabled : true;
      db()
        .prepare(
          'INSERT INTO automation_tasks VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET settings=excluded.settings, nextAt=excluded.nextAt',
        )
        .run(
          id ?? randomUUID(),
          JSON.stringify(settings),
          Number(enabled),
          enabled ? nextOccurrence(settings.trigger, Date.now()) : null,
        );
      return publish();
    },
    enable: ({ id, enabled }) => {
      const task = taskById(id);
      db()
        .prepare('UPDATE automation_tasks SET enabled=?, nextAt=? WHERE id=?')
        .run(Number(enabled), enabled ? nextOccurrence(task.trigger, Date.now()) : null, id);
      return publish();
    },
    remove: (id) => {
      db().prepare('DELETE FROM automation_tasks WHERE id=?').run(id);
      return publish();
    },
    run: (id) => startRun(taskById(id)),
  }),
  register() {
    registerNoticeSource({
      id: 'automation',
      account: () => 'local',
      refresh: async () => {},
      link: ({ sessionId }) =>
        typeof sessionId === 'string'
          ? { target: { page: 'chat', projectId: null, sessionId } }
          : null,
    });
  },
  start() {
    db().prepare("UPDATE automation_runs SET status='stopped' WHERE status='running'").run();
    const unsubscribe = onNotificationArrival((notice, body) => {
      if (notice.source === 'automation') return;
      for (const task of tasks()) {
        if (
          task.enabled &&
          task.trigger.kind === 'notification' &&
          task.trigger.sources.includes(notice.source)
        )
          startRun(task, notice, body);
      }
    });
    const tick = () => {
      const now = Date.now();
      for (const task of tasks(now)) {
        db()
          .prepare('UPDATE automation_tasks SET nextAt=? WHERE id=?')
          .run(nextOccurrence(task.trigger, now), task.id);
        startRun(task);
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  },
});
