// 真实 Pi 会话加本地 mock 模型。
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { beforeAll, expect, test, vi } from 'vitest';
import type { SubagentDetails } from '../../protocol/agent';
import type { StoredLlmProvider } from '../llm-config';
import type { RecordedRequest } from './mock-openai-server';

const state = vi.hoisted(() => ({
  root: '',
  db: null as Database.Database | null,
  provider: null as StoredLlmProvider | null,
}));
vi.mock('electron', () => ({
  app: { getPath: () => state.root },
}));
vi.mock('../providers', () => ({
  llmProviders: () => (state.provider ? [state.provider] : []),
  usableLlmProviders: () => (state.provider ? [state.provider] : []),
}));
import { setBuiltinCapabilities } from '../../capabilities/tools';

import {
  deleteSession,
  newSession,
  openSession,
  updateSessionVisibility,
} from '../session/commands';
import { askSession, cancelRun, shutdownSessions } from '../session/run';
import { live } from '../session/live';
import * as pi from '../pi';
import { listSessions, preloadPi } from '../session/store';
import { provideTestHostPorts } from '../../test/host-mock';
import { updateConfigFile } from '../../config-files';
import {
  askInput as input,
  recordRequests,
  reply,
  startMockModel,
  stopMockModel,
  toolCall,
} from '../../test/mock-model';

const toolNames = (request: RecordedRequest) =>
  ((request.body as { tools?: { function: { name: string } }[] }).tools ?? []).map(
    (tool) => tool.function.name,
  );
const children = (parentId: string) =>
  (
    state
      .db!.prepare('SELECT id FROM sessions WHERE parent_id=? ORDER BY created_at')
      .all(parentId) as { id: string }[]
  ).map(({ id }) => id);
const taskResults = (parentId: string) =>
  openSession(parentId)
    .messages.flatMap((message) => message.parts ?? [])
    .flatMap((part) => (part.type === 'tools' ? part.results : []))
    .filter((result) => result.name === 'task' || result.name === 'task_append');
beforeAll(preloadPi);

const it = test.extend('server', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'dela-subagent-'));
  const mock = await startMockModel();
  state.root = root;
  state.provider = mock.provider;
  state.db = mock.db;
  provideTestHostPorts({
    database: () => mock.db,
    paths: { storage: () => root, userData: () => root, home: () => root },
  });
  onTestFinished(async () => {
    const turns = Array.from(live.values(), (entry) => entry.run?.done);
    await shutdownSessions(1000);
    await Promise.all(turns);
    await stopMockModel(mock, root);
  });
  return mock.server;
});

it('子 Agent 历史为空、没有 task 工具，只把最终回复交回父会话；续接时保留它自己的对话', async ({
  server,
}) => {
  setBuiltinCapabilities(['read_document'], true);
  const parent = newSession(null).sessionId!;
  const { requests, stop } = recordRequests(server);
  server.enqueue(toolCall('task', { description: '整理笔记', prompt: '列出第三章要点' }));
  server.enqueue(reply('要点：极限、连续'));
  server.enqueue(reply('已整理'));
  await askSession(parent, input('帮我派人整理笔记'));
  stop();

  const [parentAsk, childAsk, parentFinal] = requests;
  expect(toolNames(parentAsk!).sort()).toEqual([
    'browser_read',
    'read_document',
    'read_skills',
    'run_code',
    'task',
    'task_append',
    'tool_search',
  ]);
  expect(toolNames(childAsk!).sort()).toEqual([
    'browser_read',
    'read_document',
    'read_skills',
    'run_code',
    'tool_search',
  ]);
  expect(JSON.stringify(childAsk!.body)).toContain('列出第三章要点');
  expect(JSON.stringify(childAsk!.body)).not.toContain('帮我派人整理笔记');
  expect(JSON.stringify(parentFinal!.body)).toContain('要点：极限、连续');

  const [child] = children(parent);
  expect(taskResults(parent)[0]!.output?.details).toMatchObject({
    taskId: child,
    status: 'completed',
    reply: '要点：极限、连续',
  } satisfies Partial<SubagentDetails>);
  expect(openSession(child!)).toMatchObject({
    subagent: { parentId: parent, description: '整理笔记' },
    running: false,
  });
  expect(listSessions(null, '').map(({ id }) => id)).not.toContain(child);
  await expect(askSession(child!, input('直接问子会话'))).rejects.toThrow('只读');

  const resumed = recordRequests(server);
  let parentCalls = 0;
  const done = server.onRequest((request) => {
    if (!JSON.stringify(request.body).includes('帮我派人整理笔记')) {
      server.enqueue(reply('例题：洛必达', 300));
      return;
    }
    server.enqueue(
      [
        toolCall('task_append', { taskId: child, content: '再补充例题' }),
        reply('已追加'),
        reply('收到例题'),
      ][parentCalls++]!,
    );
  });
  await askSession(parent, input('让它再补充例题'));
  await vi.waitFor(() => expect(openSession(parent).messages.at(-1)?.content).toBe('收到例题'), {
    timeout: 10000,
  });
  done();
  resumed.stop();
  const childRequest = resumed.requests.find(
    (r) => !JSON.stringify(r.body).includes('帮我派人整理笔记'),
  );
  expect(JSON.stringify(childRequest?.body)).toContain('要点：极限、连续');
  expect(JSON.stringify(childRequest?.body)).toContain('再补充例题');
  expect(openSession(parent).messages.filter((m) => m.task)).toHaveLength(1);
  expect(children(parent)).toEqual([child]);
  expect(openSession(parent).subagents).toEqual([{ id: child, title: '整理笔记' }]);

  const foreign = recordRequests(server);
  server.enqueue(toolCall('task_append', { content: '乱续', taskId: 'not-a-task' }));
  server.enqueue(reply('知道了'));
  await askSession(parent, input('续接一个不存在的'));
  foreign.stop();
  expect(JSON.stringify(foreign.requests[1]!.body)).toContain('Subagent not found');
});

it('任务控制按配置直调，三者都能在程序内调用，派发与追加只在顶层', async ({ server }) => {
  updateConfigFile('config.json', (file) => {
    file.toolExposure = { task_query: 'direct', task_stop: 'direct' };
  });
  const id = newSession(null).sessionId!;
  const { requests, stop } = recordRequests(server);
  server.enqueue(
    toolCall('run_code', {
      code: `
    const names = ALL_TOOLS.map(t => t.name).filter(n => n.startsWith('task')).sort();
    const tasks = await tools.task_query({});
    return [names,tasks];
  `,
    }),
  );
  server.enqueue(toolCall('task_query', {}));
  server.enqueue(reply('结束'));
  await askSession(id, input('列出任务'));
  stop();
  for (const req of requests) {
    expect(
      toolNames(req)
        .filter((name) => name.startsWith('task'))
        .sort(),
    ).toEqual(['task', 'task_append', 'task_query', 'task_stop']);
  }
  const results = openSession(id).messages.flatMap((m) => m.toolResults ?? []);
  expect(results[0]?.output?.text).toContain('[["task_output","task_query","task_stop"],[]]');
  expect(results[1]?.output?.text).toBe('[]');
});

it('关闭派发后仍可管理后台命令，单独开放 task_output 直调', async ({ server }) => {
  setBuiltinCapabilities(['task'], false);
  updateConfigFile('config.json', (file) => {
    file.toolExposure = { task_output: 'direct' };
  });
  const id = newSession(null).sessionId!;
  server.enqueue(
    toolCall('run_code', {
      code: "return ALL_TOOLS.map(t => t.name).filter(n => n.startsWith('task')).sort()",
    }),
  );
  server.enqueue(reply('检查完毕'));
  await askSession(id, input('确认任务工具'));
  expect(toolNames(server.requests[0]!).sort()).toEqual([
    'browser_read',
    'read_skills',
    'run_code',
    'task_output',
    'tool_search',
  ]);
  const output = openSession(id).messages.flatMap((m) => m.toolResults ?? [])[0]?.output;
  expect(output?.text).toContain('["task_output","task_query","task_stop"]');
});

it('子会话仍在加载时，立即追加的要求随第一轮一起发出', async ({ server, onTestFinished }) => {
  const parent = newSession(null).sessionId!;
  let ready!: () => void;
  const loading = new Promise<void>((resolve) => (ready = resolve));
  const open = pi.openPiSession;
  const spy = vi.spyOn(pi, 'openPiSession').mockImplementation(async (options) => {
    if (options.parentSession) await loading;
    return open(options);
  });
  onTestFinished(() => {
    ready();
    spy.mockRestore();
  });
  const requests: RecordedRequest[] = [];
  const stop = server.onRequest((request) => {
    requests.push(request);
    if (requests.length === 2)
      server.enqueue(toolCall('task_append', { taskId: children(parent)[0], content: '再看总结' }));
    if (requests.length === 3) server.enqueue(reply('已追加'));
  });
  onTestFinished(stop);
  server.enqueue(toolCall('task', { description: '校对', prompt: '先看前言', background: true }));
  await askSession(parent, input('委托校对'));
  server.enqueue(reply('校对完毕'));
  server.enqueue(reply('收到'));
  ready();
  await vi.waitFor(() => expect(openSession(parent).messages.at(-1)?.content).toBe('收到'), {
    timeout: 10000,
  });
  expect(taskResults(parent)[1]?.output?.isError).not.toBe(true);
  expect(JSON.stringify(requests[3]!.body)).toContain('先看前言');
  expect(JSON.stringify(requests[3]!.body)).toContain('再看总结');
  expect(children(parent)).toHaveLength(1);
});

it('运行中的子 Agent 在同一轮收到追加内容，不占第二个并发名额', async ({ server }) => {
  state
    .db!.prepare("INSERT OR REPLACE INTO workspace_settings VALUES ('subagent-limit', '1')")
    .run();
  const parent = newSession(null).sessionId!;
  const childRequests: RecordedRequest[] = [];
  let n = 0;
  const stop = server.onRequest((request) => {
    if (!JSON.stringify(request.body).includes('主会话派发')) {
      childRequests.push(request);
      server.enqueue(childRequests.length === 1 ? reply('已开始', 700) : reply('合并回复'));
      return;
    }
    n++;
    if (n === 1)
      server.enqueue(toolCall('task', { description: '阅读', prompt: '看前言', background: true }));
    else if (n === 2) server.enqueue(reply('已派发'));
    else if (n === 3)
      server.enqueue(toolCall('task_append', { taskId: children(parent)[0], content: '也看结论' }));
    else server.enqueue(reply(n === 4 ? '已追加' : '收到合并回复'));
  });
  await askSession(parent, input('主会话派发'));
  await vi.waitFor(() => expect(childRequests).toHaveLength(1));
  await askSession(parent, input('追加要求'));
  await vi.waitFor(
    () => expect(openSession(parent).messages.at(-1)?.content).toBe('收到合并回复'),
    { timeout: 10000 },
  );
  stop();
  expect(children(parent)).toHaveLength(1);
  expect(childRequests).toHaveLength(2);
  expect(JSON.stringify(childRequests[1]?.body)).toContain('也看结论');
  expect(openSession(parent).messages.filter((m) => m.task)).toHaveLength(1);
});

it('父会话停止时连带中止子 Agent，子会话保留并记为停止', async ({ server }) => {
  const parent = newSession(null).sessionId!;
  server.enqueue(toolCall('task', { description: '慢任务', prompt: '慢慢做' }));
  server.enqueue(reply('做到一半', 3000));
  let childAsked!: () => void;
  const asked = new Promise<void>((resolve) => (childAsked = resolve));
  let count = 0;
  const stop = server.onRequest(() => {
    if (++count === 2) childAsked();
  });
  const turn = askSession(parent, input('派个慢任务'));
  await asked;
  stop();
  const agents = openSession(parent).subagents;
  expect(agents).toEqual([{ id: children(parent)[0], title: '慢任务' }]);
  cancelRun(parent);
  await turn;
  expect(openSession(parent).subagents).toEqual(agents);

  const [child] = children(parent);
  const view = openSession(child!);
  expect(view.running).toBe(false);
  expect(view.messages.at(-1)).toMatchObject({
    role: 'assistant',
    stopped: true,
  });
  expect(taskResults(parent)[0]!.output).toMatchObject({
    isError: true,
    details: { taskId: child, status: 'stopped' },
  });
});

it('后台子 Agent 立即返回并占用并发名额，结束时把最终回复作为通知交回父会话', async ({
  server,
}) => {
  state
    .db!.prepare("INSERT OR REPLACE INTO workspace_settings VALUES ('subagent-limit', '1')")
    .run();
  const parent = newSession(null).sessionId!;
  const parentRequests: RecordedRequest[] = [];
  const stop = server.onRequest((request) => {
    if (!JSON.stringify(request.body).includes('派个后台的')) {
      server.enqueue(reply('整理完了：三点', 800));
      return;
    }
    parentRequests.push(request);
    server.enqueue(
      [
        toolCall('task', {
          description: '后台整理',
          prompt: '慢慢整理',
          background: true,
        }),
        toolCall('task', { description: '再派', prompt: '超出名额' }),
        reply('已派出'),
        reply('子 Agent 交回了'),
      ][parentRequests.length - 1]!,
    );
  });
  await askSession(parent, input('派个后台的'));
  expect(parentRequests).toHaveLength(3);
  expect(taskResults(parent)[0]!.output?.details).toMatchObject({
    status: 'running',
    background: true,
  } satisfies Partial<SubagentDetails>);
  expect(JSON.stringify(parentRequests[2]!.body)).toContain('subagent limit reached (1)');
  await vi.waitFor(() => expect(parentRequests).toHaveLength(4), {
    timeout: 10_000,
  });
  await vi.waitFor(() => expect(openSession(parent).running).toBe(false), {
    timeout: 10_000,
  });
  stop();

  expect(JSON.stringify(parentRequests[3]!.body)).toContain('整理完了：三点');
  const [child] = children(parent);
  expect(openSession(parent).messages.filter((message) => message.task)).toMatchObject([
    {
      task: {
        taskId: child,
        kind: 'subagent',
        status: 'completed',
        label: '后台整理',
      },
    },
  ]);
  expect(openSession(parent).messages.at(-1)).toMatchObject({
    content: '子 Agent 交回了',
  });
});

it('归档父会话时子会话一并归档，删除时一并删除', async ({ server }) => {
  const parent = newSession(null).sessionId!;
  server.enqueue(toolCall('task', { description: '随手', prompt: '做一下' }));
  server.enqueue(reply('好了'));
  server.enqueue(reply('完成'));
  await askSession(parent, input('派一个'));
  const [child] = children(parent);
  const archived = () =>
    (
      state.db!.prepare('SELECT archived FROM sessions WHERE id=?').get(child) as {
        archived: number;
      }
    ).archived;

  updateSessionVisibility(parent, { archived: true });
  expect(archived()).toBe(1);
  updateSessionVisibility(parent, { archived: false });
  expect(archived()).toBe(0);
  await deleteSession(parent);
  expect(state.db!.prepare('SELECT id FROM sessions WHERE id=?').get(child)).toBeUndefined();
});
