import { randomUUID } from 'node:crypto';
import { defineModule } from '../../src/app/module';
import { emit, hostPorts } from '@dela-agent/platform/ports';
import { errorMessage, implement } from '@dela-agent/platform/contract';
import { askSession } from '@dela-agent/harness/runs';
import { setSessionEffort, setSessionModel } from '@dela-agent/harness/commands';
import {
  insertSession,
  preloadPi,
  row,
  sessionCwd,
  type SessionRow,
  storeModel,
  storeTitle,
} from '@dela-agent/harness/sessions';
import { registerSearchProvider } from '../../src/modules/search';
import {
  type StoredNotice,
  onNotificationArrival,
  publishNotificationState,
  registerNoticeSource,
  systemNotifyItem,
  upsertNotification,
} from '../../src/modules/messages';
import {
  automationContract,
  type AutomationRun,
  type AutomationTask,
  type TaskSettings,
} from './contract';
import { automationSchema } from './data/schema';
import { nextOccurrence } from './main/schedule';
import { automationSearch } from './main/search';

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
  return rows.map(({ id, settings, enabled, nextAt }) => {
    const parsed = JSON.parse(settings) as Partial<TaskSettings>;
    return {
      isolated: true,
      projectId: null,
      ...parsed,
      id,
      enabled: Boolean(enabled),
      nextAt,
    } as AutomationTask;
  });
}
function state() {
  const runs = db()
    .prepare('SELECT * FROM automation_runs ORDER BY startedAt DESC, rowid DESC')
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
// 共用会话下次运行时才应用新模型和推理强度。
async function applyModelSettings(stored: SessionRow, task: AutomationTask) {
  const changed =
    stored.provider_id !== task.providerId ||
    stored.model !== task.model ||
    stored.effort !== task.effort;
  if (changed) {
    await setSessionModel(stored.id, task.providerId, task.model);
    if (task.effort !== null) await setSessionEffort(stored.id, task.effort);
  }
}

function startRun(task: AutomationTask, notice?: StoredNotice, body?: string) {
  // 共用模式续写同一会话：上次运行还没结束就跳过本次触发，避免两条指令并进同一轮。
  if (!task.isolated) {
    const pending = db()
      .prepare(
        "SELECT sessionId FROM automation_runs WHERE taskId=? AND status='running' ORDER BY startedAt DESC LIMIT 1",
      )
      .get(task.id) as { sessionId: string } | undefined;
    if (pending) return publish();
  }
  const id = randomUUID();
  const lastRun = task.isolated
    ? undefined
    : (db()
        .prepare(
          'SELECT sessionId FROM automation_runs WHERE taskId=? ORDER BY startedAt DESC, rowid DESC LIMIT 1',
        )
        .get(task.id) as { sessionId: string } | undefined);
  const previous = lastRun && row(lastRun.sessionId);
  // 项目降为文件夹时，旧会话的项目和 cwd 都会变成空值；“无”只续写有私有目录的会话。
  const reuse =
    previous?.project_id === task.projectId && (task.projectId !== null || previous.cwd !== null);
  const sessionId = reuse ? previous.id : insertSession(task.projectId, 'automation-sessions');
  if (!reuse) {
    storeModel(sessionId, task.providerId, task.model, task.effort);
    storeTitle(sessionId, task.name);
  }
  db()
    .prepare("INSERT INTO automation_runs VALUES (?, ?, ?, ?, 'running', NULL)")
    .run(id, task.id, sessionId, Date.now());
  async function execute() {
    let status: AutomationRun['status'] = 'completed';
    let error: string | null = null;
    try {
      if (task.projectId && hostPorts().projects.remoteOf(task.projectId))
        throw new Error('该任务关联远程项目，已阻止在本机执行。请在远程项目工作台发起任务。');
      await preloadPi();
      if (task.projectId !== null) sessionCwd(task.projectId, null);
      if (reuse) await applyModelSettings(previous, task);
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
  schema: automationSchema,
  ipc: implement(automationContract, {
    state,
    save: ({ id, settings }) => {
      if (settings.projectId !== null && !hostPorts().projects.find(settings.projectId))
        throw new Error('工作目录所选的项目已不存在，请重新选择');
      if (settings.projectId && hostPorts().projects.remoteOf(settings.projectId))
        throw new Error('自动化目前只支持本地项目');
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
      link: ({ sessionId }) => {
        if (typeof sessionId !== 'string') return null;
        const run = db()
          .prepare('SELECT taskId FROM automation_runs WHERE sessionId=?')
          .get(sessionId) as { taskId: string } | undefined;
        return run ? { target: { page: 'automation', taskId: run.taskId, sessionId } } : null;
      },
    });
    registerSearchProvider(automationSearch);
  },
  start() {
    db().prepare("UPDATE automation_runs SET status='stopped' WHERE status='running'").run();
    const unsubscribe = onNotificationArrival(
      (notice, body) => {
        if (notice.source === 'automation') return;
        for (const task of tasks()) {
          if (
            task.enabled &&
            task.trigger.kind === 'notification' &&
            task.trigger.sources.includes(notice.source)
          )
            startRun(task, notice, body);
        }
      },
      () =>
        tasks().flatMap((task) =>
          task.enabled && task.trigger.kind === 'notification' ? task.trigger.sources : [],
        ),
    );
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

export default automationModule;
