// 真实 Pi 会话加本地 mock 模型。
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { StoredLlmProvider } from '../llm-config';
import { mockFrames, type MockOpenAiServer, type RecordedRequest } from './mock-openai-server';

const root = mkdtempSync(join(tmpdir(), 'dela-task-notice-'));
const state = vi.hoisted(() => ({
  db: null as Database.Database | null,
  provider: null as StoredLlmProvider | null,
}));
vi.mock('electron', () => ({
  app: { getPath: () => root, isPackaged: false, getAppPath: () => root },
}));
vi.mock('../providers', () => ({
  llmProviders: () => (state.provider ? [state.provider] : []),
  usableLlmProviders: () => (state.provider ? [state.provider] : []),
}));
vi.mock('../environment', () => ({
  agentEnvironment: () => ({
    sessionOptions: async () => ({
      appendSystemPrompt: [],
      customTools: [],
      shellPath: testBash(),
      skillPaths: [],
      globalSkillDirs: [],
      disabledSkills: new Set(),
      disabledTools: [],
    }),
  }),
}));
vi.mock('node-pty', () => ({ spawn: vi.fn() }));

import { newSession, openSession } from '../session/commands';
import { sessionBranch, sessionRunning } from '../session/live';
import {
  askSession,
  cancelRun,
  ensureLive,
  shutdownSessions,
  withdrawQueued,
} from '../session/run';
import type { TaskNotice } from '../tasks';
import { TASK_NOTICE } from '../session/projection';
import { preloadPi } from '../session/store';
import { sessionTurns } from '../session-read';
import { testBash } from '../../test/bash';
import { provideTestHostPorts } from '../../test/host-mock';
import {
  askInput as input,
  recordRequests,
  reply,
  startMockModel,
  stopMockModel,
  toolCall,
} from '../../test/mock-model';

provideTestHostPorts({ database: () => state.db!, paths: { bash: testBash } });

const backgroundBash = (command: string) =>
  toolCall('run_code', {
    code: `return await tools.bash(${JSON.stringify({ command, background: true })})`,
  });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const idle = (id: string) =>
  vi.waitFor(() => expect(sessionRunning(id)).toBe(false), { timeout: 10_000 });
let server: MockOpenAiServer;
const recorded = () => recordRequests(server);

beforeAll(async () => {
  const mock = await startMockModel();
  server = mock.server;
  state.provider = mock.provider;
  state.db = mock.db;
  await preloadPi();
});

afterAll(async () => {
  await shutdownSessions(1000);
  await stopMockModel({ server, db: state.db }, root);
});

it('同一个程序内启动后台命令，按编号查询、读取并停止，历史保留全部子调用', async () => {
  const parent = newSession(null).sessionId!;
  server.enqueue(
    toolCall('run_code', {
      code: `
    const {taskId} = await tools.bash({command:'sleep 20',background:true});
    const [task] = await tools.task_query({taskId,status:'running'});
    const log = await tools.task_output({taskId});
    const stop = await tools.task_stop({taskId});
    return [task.kind,task.status,log.status,log.nextOffset,stop];
  `,
    }),
  );
  server.enqueue(reply('已请求停止'));
  server.enqueue(reply('收到停止通知'));
  await askSession(parent, input('确认后台命令状态后停止'));
  await vi.waitFor(
    () => expect(openSession(parent).messages.some((m) => m.task?.status === 'stopped')).toBe(true),
    { timeout: 10000 },
  );
  await idle(parent);
  const results = openSession(parent).messages.flatMap((m) => m.toolResults ?? []);
  expect(results).toHaveLength(1);
  expect(results[0]?.output?.text).toContain('["bash","running","running",0,"Stopped."]');
  expect(results[0]?.output?.details).toMatchObject({
    complete: true,
    calls: ['bash', 'task_query', 'task_output', 'task_stop'].map((name) => ({
      name,
      status: 'ok',
    })),
  });
}, 15000);

it('父会话空闲时自动开一轮处理通知，界面显示运行中；只投递一次，会话读取里自成一轮', async () => {
  const parent = newSession(null).sessionId!;
  const requests: RecordedRequest[] = [];
  let runningAtWake = false;
  const stop = server.onRequest((request) => {
    requests.push(request);
    if (requests.length === 3) runningAtWake = sessionRunning(parent);
  });
  server.enqueue(backgroundBash('sleep 0.3; echo 构建完成'));
  server.enqueue(reply('已在后台构建'));
  server.enqueue(reply('构建好了'));
  await askSession(parent, input('后台跑构建'));
  expect(requests).toHaveLength(2);
  await vi.waitFor(() => expect(requests).toHaveLength(3), { timeout: 10_000 });
  await idle(parent);
  await sleep(300);
  stop();

  expect(runningAtWake).toBe(true);
  expect(requests).toHaveLength(3);
  expect(JSON.stringify(requests[2]!.body)).toContain('构建完成');
  const messages = openSession(parent).messages;
  const notice = messages.find((message) => message.task);
  expect(messages.filter((message) => message.task)).toHaveLength(1);
  expect(notice!.task).toMatchObject({ kind: 'bash', status: 'completed' });
  expect(notice!.content).toBe('```\n构建完成\n```');
  expect(messages[messages.indexOf(notice!) + 1]).toMatchObject({
    role: 'assistant',
    content: '构建好了',
    turnId: notice!.task!.turnId,
  });
  const last = sessionTurns(sessionBranch(parent).branch).at(-1)!;
  expect(last).toMatchObject({
    turnId: notice!.task!.turnId,
    reply: '构建好了',
    status: 'completed',
  });
  expect(last.user).toContain('构建完成');
});

it('主对话停止不影响后台任务，之后正常结束的任务仍会唤醒父会话', async () => {
  const parent = newSession(null).sessionId!;
  const { requests, stop } = recorded();
  server.enqueue(backgroundBash('sleep 1; echo 迟到的结果'));
  server.enqueue(reply('慢慢说', 3000));
  const turn = askSession(parent, input('跑完再说'));
  await vi.waitFor(() => expect(requests).toHaveLength(2), { timeout: 10_000 });
  cancelRun(parent);
  await turn;
  server.enqueue(reply('看到迟到的结果'));
  await vi.waitFor(() => expect(requests).toHaveLength(3), { timeout: 10_000 });
  await idle(parent);
  stop();

  expect(JSON.stringify(requests[2]!.body)).toContain('迟到的结果');
  expect(openSession(parent).messages.at(-1)).toMatchObject({
    content: '看到迟到的结果',
  });
});

it.each(['withdraw', 'stop', 'compact'] as const)(
  '多条任务通知在 %s 后各送达一次',
  async (mode) => {
    const id = newSession(null).sessionId!;
    const entry = await ensureLive(id);
    entry.session.settingsManager.applyOverrides({
      compaction: { enabled: mode === 'compact', reserveTokens: 512, keepRecentTokens: 64 },
    });
    const { requests, stop } = recorded();
    server.enqueue(reply('正在处理', 500));
    const turn = askSession(id, input('处理任务'));
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    const notices: TaskNotice[] = [1, 2, 3].map((index) => ({
      text: `Task ${index} completed.`,
      details: {
        taskId: `task-${index}`,
        kind: 'bash',
        label: `task ${index}`,
        status: 'completed',
        noticeId: `notice-${index}`,
        durationMs: 1,
        bodyStart: 0,
      },
    }));
    const deliver = entry.session.sendCustomMessage.bind(entry.session);
    const send = vi.spyOn(entry.session, 'sendCustomMessage');
    try {
      for (const notice of notices) {
        entry.run!.notices.push(notice);
        await entry.session.sendCustomMessage({
          customType: TASK_NOTICE,
          content: notice.text,
          details: notice.details,
          display: true,
        });
      }
      expect(entry.session.agent.peekQueuedMessages()).toHaveLength(1);
      if (mode === 'stop') cancelRun(id);
      else {
        if (mode === 'withdraw') {
          await askSession(id, input('撤回这条补充'));
          expect(withdrawQueued(id)?.text).toBe('撤回这条补充');
          expect(withdrawQueued(id)).toBeNull();
        }
        server.enqueue(reply('收到第一个结果'));
        server.enqueue(reply('收到第二个结果'));
        const last = reply(mode === 'compact' ? '所有任务已完成。'.repeat(100) : '全部完成');
        if (mode === 'compact')
          last.frames.push(mockFrames.usageFrame(entry.session.model!.contextWindow - 100, 10));
        server.enqueue(last);
        if (mode === 'compact') {
          server.enqueue(reply('历史任务均已完成。'));
          server.enqueue(reply('最后一个任务也已完成。'));
          // 捕获重复补发，同时让失败时的会话正常结束。
          send.mockImplementation(async (message, options) => {
            if (options?.triggerTurn) return;
            return deliver(message, options);
          });
        }
      }
      await turn;
      await idle(id);
      const branch = sessionBranch(id).branch;
      const delivered = branch.flatMap((item) =>
        item.type === 'custom_message' && item.customType === TASK_NOTICE ? [item.details] : [],
      );
      expect(delivered).toEqual(notices.map((notice) => notice.details));
      if (mode === 'compact') {
        expect(branch.some((item) => item.type === 'compaction')).toBe(true);
        expect(
          entry.session.messages.some(
            (message) => message.role === 'custom' && message.customType === TASK_NOTICE,
          ),
        ).toBe(false);
        expect(send).toHaveBeenCalledTimes(3);
      }
    } finally {
      send.mockRestore();
      cancelRun(id);
      await turn;
      stop();
    }
  },
);
