// 真实 Pi 会话加本地 mock 模型。
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { MockOpenAiServer, ScriptedResponse } from './mock-openai-server';

const root = mkdtempSync(join(tmpdir(), 'dela-fork-'));
const state = vi.hoisted(() => ({
  db: null as Database.Database | null,
  provider: null as unknown,
}));
vi.mock('electron', () => ({ app: { getPath: () => root }, shell: {} }));
vi.mock('../providers', () => ({
  llmProviders: () => [state.provider],
  usableLlmProviders: () => [state.provider],
}));
vi.mock('../environment', () => ({
  agentEnvironment: () => ({
    sessionOptions: async () => ({
      appendSystemPrompt: [],
      customTools: [],
      shellPath: process.env.SHELL ?? 'bash',
      skillPaths: [],
      globalSkillDirs: [],
      disabledSkills: new Set(),
      disabledTools: [],
    }),
  }),
}));

import { provideTestHostPorts } from '../../test/host-mock';
import { reply, startMockModel, stopMockModel } from '../../test/mock-model';
import { hostPorts } from '@dela-agent/platform/ports';

import { forkSession, newSession, openSession, runSessionCommand } from '../session/commands';
import { askSession, shutdownSessions } from '../session/run';
import * as store from '../session/store';

const ask = (id: string, text: string) =>
  askSession(id, { text, attachments: [], context: [], comments: [] });

let server: MockOpenAiServer;

beforeAll(async () => {
  provideTestHostPorts({ paths: { userData: () => root }, database: () => state.db! });
  const mock = await startMockModel();
  server = mock.server;
  state.provider = mock.provider;
  state.db = mock.db;
  await store.preloadPi();
});

afterAll(async () => {
  await shutdownSessions(1000);
  await stopMockModel({ server, db: state.db }, root);
});

it('只用首问正文生成一次标题，等待期间可以追问和手动改名', async ({ onTestFinished }) => {
  const id = newSession(null).sessionId!;
  const save = vi.spyOn(store, 'storeGeneratedTitle');
  onTestFinished(() => save.mockRestore());
  let finishTitle!: (response: ScriptedResponse) => void;
  server.titleResponse = new Promise<ScriptedResponse>((resolve) => {
    finishTitle = resolve;
  });
  const before = server.titleRequests.length;
  server.enqueue(reply('first answer'));
  await askSession(id, {
    text: '帮我制定复习计划',
    attachments: [],
    context: ['file.txt'],
    comments: [],
  });
  expect(store.row(id).title).toBe('帮我制定复习计划');
  server.enqueue(reply('second answer'));
  const continued = await ask(id, '第二问');
  expect(continued.messages).toHaveLength(4);
  await runSessionCommand(id, 'name', '我的标题');
  finishTitle(reply('{"title":"复习计划"}'));
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(store.row(id).title).toBe('我的标题');
  const requests = server.titleRequests.slice(before);
  expect(requests).toHaveLength(1);
  expect(requests[0]?.body).toMatchObject({
    model: 'mock-model',
    messages: [{ role: 'system' }, { role: 'user', content: '帮我制定复习计划' }],
  });
  expect(requests[0]?.body).not.toHaveProperty('tools');
});

it('从中间一条回复分支：继承生成的标题和截至该处的历史，原会话照常继续', async () => {
  const source = newSession(null).sessionId!;
  server.titleResponse = reply('{"title":"复习计划"}');
  server.enqueue(reply('first answer'));
  await ask(source, '第一问');
  await vi.waitFor(() => expect(store.row(source).title).toBe('复习计划'));
  expect(hostPorts().broadcaster.send).toHaveBeenCalledWith('agent:session-title-changed', {
    projectId: null,
  });
  server.enqueue(reply('second answer'));
  const asked = await ask(source, '第二问');

  const [, firstReply, , secondReply] = asked.messages;
  expect(firstReply?.entryId).toBeTruthy();
  expect(secondReply?.entryId).toBeTruthy();
  const sourceRow = state.db!.prepare('SELECT * FROM sessions WHERE id=?').get(source) as {
    file: string;
    cwd: string;
    title: string;
  };
  const before = readFileSync(sourceRow.file, 'utf8');

  const forked = await forkSession(source, firstReply!.entryId!);
  expect(forked.messages.map((message) => message.content)).toEqual(['第一问', 'first answer']);
  expect(forked).toMatchObject({ providerId: 'p1', model: 'mock-model', cwd: sourceRow.cwd });
  expect(
    state.db!.prepare('SELECT title, message_count FROM sessions WHERE id=?').get(forked.sessionId),
  ).toEqual({
    title: `分支：${sourceRow.title}`,
    message_count: 1,
  });
  expect(readFileSync(sourceRow.file, 'utf8')).toBe(before);

  server.enqueue(reply('third answer'));
  await ask(source, '第三问');
  expect(openSession(source).messages).toHaveLength(6);
  expect(openSession(forked.sessionId!).messages).toHaveLength(2);

  server.enqueue(reply('forked answer'));
  const continued = await ask(forked.sessionId!, '分支里接着问');
  expect(continued.messages.map((message) => message.content)).toEqual([
    '第一问',
    'first answer',
    '分支里接着问',
    'forked answer',
  ]);
  expect(readFileSync(sourceRow.file, 'utf8')).not.toContain('forked answer');
});
