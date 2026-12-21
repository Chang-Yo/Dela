import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { coreSchema } from '@dela-agent/harness/schema';
import { listSessions, preloadPi, storeActivity } from '@dela-agent/harness/sessions';
import { provideTestHostPorts } from '@dela-agent/harness/testing';
import { registerNoticeSource, systemNotifyItem } from '../../../src/modules/messages';
import { automationModule } from '..';
import type { AutomationState, TaskSettings } from '../contract';

vi.mock('@dela-agent/harness/runs', () => ({
  askSession: async (sessionId: string) => storeActivity(sessionId, 1),
}));

it('共用会话只续写最近一次且项目相同的会话，切换项目保留两处入口', async () => {
  const db = new Database(':memory:');
  const root = mkdtempSync(join(tmpdir(), 'dela-automation-'));
  const a = randomUUID();
  const b = randomUUID();
  const remote = randomUUID();
  const projects = new Set<string>([a, b, remote]);
  try {
    provideTestHostPorts({
      database: () => db,
      paths: { storage: () => root },
      projects: {
        find: (id) => (projects.has(id) ? { name: id, path: root } : null),
        local: () => [],
        remoteOf: (id) =>
          id === remote
            ? { id, remoteId: remote, path: root, label: 'Linux', target: { host: 'test' } }
            : null,
      },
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
    const id = randomUUID();
    db.prepare('INSERT INTO automation_tasks (id, settings, enabled) VALUES (?, ?, 1)').run(
      id,
      JSON.stringify(settings),
    );
    expect(call('state').tasks[0]?.projectId).toBeNull();
    const select = (projectId: string) =>
      call('save', { id, settings: { ...settings, projectId } });
    const run = async (status = 'completed') => {
      const latest = call('run', id).runs[0]!;
      await vi.waitFor(() =>
        expect(call('state').runs[0]).toMatchObject({ id: latest.id, status }),
      );
      return latest.sessionId;
    };
    expect(() => select(remote)).toThrow('只支持本地');
    select(a);
    const first = await run();
    select(b);
    const second = await run();
    expect(await run()).toBe(second);
    expect(listSessions(a, '').map((item) => item.id)).toEqual([first]);
    expect(listSessions(b, '').map((item) => item.id)).toEqual([second]);
    expect(new Set(call('state').runs.map((item) => item.sessionId))).toEqual(
      new Set([first, second]),
    );
    select(a);
    expect(await run()).not.toBe(first);
    projects.delete(a);
    await run('failed');
    expect(call('state').runs[0]?.error).toContain('项目不存在');
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('不装通知中心时，自动化只响应指定来源，停止后不再接收消息', async () => {
  const db = new Database(':memory:');
  const root = mkdtempSync(join(tmpdir(), 'dela-notice-task-'));
  try {
    provideTestHostPorts({ database: () => db, paths: { storage: () => root } });
    for (const sql of [...coreSchema.tables, ...automationModule.schema!.tables]) db.exec(sql);
    await preloadPi();
    const call = (action: string, input?: unknown) =>
      automationModule.ipc!.call(action, input) as AutomationState;
    for (const id of ['first', 'second']) {
      registerNoticeSource({
        id,
        account: () => 'local',
        refresh: async () => {},
        link: () => ({ target: { url: 'https://example.org' } }),
      });
    }
    const settings: TaskSettings = {
      name: '整理通知',
      prompt: '提取时间',
      providerId: 'test',
      model: 'test',
      effort: null,
      isolated: true,
      notify: false,
      push: false,
      projectId: null,
      trigger: { kind: 'notification', sources: ['first'] },
    };
    call('save', { settings });
    const send = (source: string, id: string) =>
      systemNotifyItem({ id, source, title: '活动', href: {} }, '明天下午');
    const stop = automationModule.start!();
    try {
      send('second', 'other');
      expect(call('state').runs).toHaveLength(0);
      send('first', 'accepted');
      await vi.waitFor(() => expect(call('state').runs[0]?.status).toBe('completed'));
    } finally {
      stop?.();
    }
    send('first', 'stopped');
    expect(call('state').runs).toHaveLength(1);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
