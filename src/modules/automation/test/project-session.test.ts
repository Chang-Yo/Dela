import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { coreSchema } from '../../../core/data/schema';
import {
  listSessions,
  preloadPi,
  row,
  sessionCwd,
  storeActivity,
} from '../../../core/agent/session/store';
import { provideTestHostPorts } from '../../../core/test/host-mock';
import { automationModule } from '..';
import type { AutomationState, TaskSettings } from '../contract';

vi.mock('../../../core/agent/session/run', () => ({
  askSession: async (sessionId: string) => storeActivity(sessionId, 1),
}));

it('共用会话只续写最近一次且项目相同的会话，切换项目保留两处入口', async () => {
  const db = new Database(':memory:');
  const root = mkdtempSync(join(tmpdir(), 'dela-automation-'));
  const a = randomUUID();
  const b = randomUUID();
  const projects = new Map<string, { name: string; path: string }>(
    [a, b].map((id) => {
      const path = join(root, id);
      mkdirSync(path);
      return [id, { name: id, path }] as const;
    }),
  );
  try {
    provideTestHostPorts({
      database: () => db,
      paths: { storage: () => root },
      projects: { find: (id) => projects.get(id) ?? null, local: () => [], remoteOf: () => null },
    });
    for (const sql of [...coreSchema.tables, ...automationModule.schema!.tables]) db.exec(sql);
    await preloadPi();
    const call = (action: string, input?: unknown) =>
      automationModule.ipc!.call(action, input) as AutomationState;
    const settings = {
      name: '日报',
      prompt: '检查当前目录',
      model: 'test',
      providerId: 'test',
      effort: null,
      isolated: false,
      notify: false,
      push: false,
      trigger: { kind: 'daily', minuteOfDay: 540 },
    } satisfies Omit<TaskSettings, 'projectId'>;
    const task = call('save', { settings }).tasks[0]!;
    db.prepare('UPDATE automation_tasks SET settings=? WHERE id=?').run(
      JSON.stringify(settings),
      task.id,
    );
    expect(call('state').tasks[0]?.projectId).toBeNull();
    const select = (projectId: string | null, isolated = false) =>
      call('save', { id: task.id, settings: { ...settings, projectId, isolated } });
    const run = async (status = 'completed') => {
      const latest = call('run', task.id).runs[0]!;
      await vi.waitFor(() =>
        expect(call('state').runs[0]).toMatchObject({ id: latest.id, status }),
      );
      return latest.sessionId;
    };
    const privateId = await run();
    expect(row(privateId).cwd).toBe(join(root, 'automation-sessions', privateId));
    select(a);
    const first = await run();
    expect(sessionCwd(row(first).project_id, row(first).cwd)).toBe(projects.get(a)!.path);
    select(b);
    const second = await run();
    expect(await run()).toBe(second);
    expect(listSessions(a, '').map((item) => item.id)).toEqual([first]);
    expect(listSessions(b, '').map((item) => item.id)).toEqual([second]);
    expect(new Set(call('state').runs.map((item) => item.sessionId))).toEqual(
      new Set([privateId, first, second]),
    );
    select(a);
    expect(await run()).not.toBe(first);
    select(null);
    expect(row(await run()).cwd).toContain('automation-sessions');
    select(b, true);
    expect(await run()).not.toBe(await run());
    projects.delete(b);
    await run('failed');
    expect(call('state').runs[0]?.error).toContain('项目不存在');
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
