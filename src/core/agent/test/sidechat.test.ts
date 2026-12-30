// 真实 Pi 会话加本地 mock 模型。
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { StoredLlmProvider } from '../llm-config';
import type { MockOpenAiServer, RecordedRequest } from './mock-openai-server';

const root = mkdtempSync(join(tmpdir(), 'dela-sidechat-'));
const state = vi.hoisted(() => ({
  db: null as Database.Database | null,
  provider: null as StoredLlmProvider | null,
}));
vi.mock('electron', () => ({ app: { getPath: () => root }, shell: {} }));
vi.mock('../providers', () => ({
  llmProviders: () => (state.provider ? [state.provider] : []),
  usableLlmProviders: () =>
    state.provider?.enabled && state.provider.apiKey ? [state.provider] : [],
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
import { askInput as input, reply, startMockModel, stopMockModel } from '../../test/mock-model';
import {
  deleteSession,
  newSession,
  openSession,
  runSessionCommand,
  sessionExportBranch,
  setSessionEffort,
  setSessionModel,
  updateSessionVisibility,
} from '../session/commands';
import { askSession, invalidateSessions, shutdownSessions } from '../session/run';
import {
  archivedSessions,
  listChildSessions,
  listSessions,
  preloadPi,
  row,
  searchSessionTitles,
} from '../session/store';
import {
  askSidechat,
  closeSidechat,
  createSidechat,
  keepSidechat,
  openSidechat,
} from '../sidechat';

const sent = (request: RecordedRequest) =>
  (request.body as { messages: { content: unknown }[] }).messages.map((message) =>
    JSON.stringify(message.content),
  );
const fileOf = (id: string) =>
  (
    state.db!.prepare('SELECT file FROM sessions WHERE id=?').get(id) as {
      file: string;
    }
  ).file;
const rowCount = () =>
  (
    state.db!.prepare('SELECT COUNT(*) AS n FROM sessions').get() as {
      n: number;
    }
  ).n;
const sessionFiles = () => readdirSync(join(root, 'pi', 'sessions'), { recursive: true }).length;

async function capture<T>(action: () => Promise<T>) {
  const requests: RecordedRequest[] = [];
  const stop = server.onRequest((request) => requests.push(request));
  try {
    return { result: await action(), requests };
  } finally {
    stop();
  }
}

const send = vi.fn();
let server: MockOpenAiServer;

beforeAll(async () => {
  provideTestHostPorts({
    paths: { userData: () => root, home: () => root },
    database: () => state.db!,
    broadcaster: { send, subscribe: vi.fn() },
  });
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

it('旁问借用主会话的上下文，独立保存、重开和继续，只有未发过消息的旁问能复用', async () => {
  const parent = newSession(null, true).sessionId!;
  server.enqueue(reply('主回答'));
  await askSession(parent, input('主问题'));
  const original = readFileSync(fileOf(parent), 'utf8');
  const side = createSidechat(parent);
  const id = side.sessionId!;
  expect(side.messages).toEqual([]);
  await expect(askSession(id, { ...input('误改主问题'), replaceLastUser: true })).rejects.toThrow(
    '没有可编辑的消息',
  );
  expect(createSidechat(parent).sessionId).toBe(id);
  server.enqueue(reply('旁问回答'));
  const { result, requests } = await capture(() =>
    askSession(id, {
      ...input('旁问问题'),
      comments: [{ quote: '主回答', comment: '' }],
    }),
  );
  expect(sent(requests[0]!).join('')).toContain('主问题');
  expect(result.messages.map((m) => m.content)).toEqual(['旁问问题', '旁问回答']);
  expect(listChildSessions(parent, 'sidechat')).toEqual([{ id, title: '旁问问题' }]);
  expect(openSession(parent).subagents).toEqual([]);
  expect(listSessions(null, '').some((s) => s.id === id)).toBe(false);
  expect(searchSessionTitles('旁问问题', 20)).toEqual([]);
  expect(readFileSync(fileOf(parent), 'utf8')).toBe(original);
  invalidateSessions();
  const reopened = openSession(id);
  expect(reopened.sidechat?.parentId).toBe(parent);
  expect(reopened.messages).toEqual(result.messages);
  const branch = await sessionExportBranch(id);
  const exported = branch.flatMap((item) =>
    item.type === 'message' && item.message.role !== 'system' ? [item.message.role] : [],
  );
  expect(exported).toEqual(['user', 'assistant']);
  const next = createSidechat(parent).sessionId!;
  expect(next).not.toBe(id);
  expect(createSidechat(parent).sessionId).toBe(next);
  server.enqueue(reply('接着回答'));
  const continued = await capture(() => askSession(id, input('接着问')));
  expect(continued.result.messages).toHaveLength(4);
  expect(sent(continued.requests[0]!).join('')).toContain('旁问回答');
  server.enqueue(reply('修改后回答'));
  const edited = await askSession(id, { ...input('修改旁问'), replaceLastUser: true });
  expect(edited.messages.map((m) => m.content)).toEqual([
    '旁问问题',
    '旁问回答',
    '修改旁问',
    '修改后回答',
  ]);
  expect(openSession(next).messages).toEqual([]);
  expect(openSession(parent).messages).toHaveLength(2);
  updateSessionVisibility(parent, { archived: true });
  expect(archivedSessions().map((s) => s.id)).toEqual([parent]);
  expect(listChildSessions(parent, 'sidechat')).toEqual([]);
  updateSessionVisibility(parent, { archived: false });
  expect(listChildSessions(parent, 'sidechat')).toHaveLength(2);
  expect(new Set(await deleteSession(parent))).toEqual(new Set([parent, id, next]));
  expect(() => row(id)).toThrow();
  expect(() => row(next)).toThrow();
}, 30_000);

it('主会话还在回答时只借用已经完成的对话，旁问发出后即可另开一个', async () => {
  const parent = newSession(null, true).sessionId!;
  server.enqueue(reply('已完成的回答'));
  await askSession(parent, input('上轮问题'));
  const nextRequest = () =>
    new Promise<void>((resolve) => {
      const stop = server.onRequest(() => {
        stop();
        resolve();
      });
    });
  const mainStarted = nextRequest();
  server.enqueue(reply('还在生成的回答'));
  const main = askSession(parent, input('正在回答的问题'));
  await mainStarted;
  const side = createSidechat(parent).sessionId!;
  await main;
  const sideStarted = nextRequest();
  server.enqueue(reply('另一个回答'));
  const pending = capture(() => askSession(side, input('一个新问题')));
  await sideStarted;
  expect(openSession(side).running).toBe(true);
  const another = createSidechat(parent).sessionId!;
  expect(another).not.toBe(side);
  const { requests } = await pending;
  expect(sent(requests[0]!).join('')).toContain('已完成的回答');
  expect(sent(requests[0]!).join('')).not.toContain('正在回答的问题');
  expect(createSidechat(parent).sessionId).toBe(another);
});

it('空主会话仍保留旁问入口，旁问继承模型和思考强度，切换后各自保存', async () => {
  const provider = state.provider!;
  state.provider = {
    ...provider,
    models: ['mock-model', 'other'],
    modelConfigs: {
      'mock-model': { effortLevels: ['low', 'high'] },
      other: { effortLevels: ['medium', 'high'] },
    },
  };
  try {
    const parent = newSession(null, true).sessionId!;
    await setSessionModel(parent, provider.id, 'mock-model');
    await setSessionEffort(parent, 'high');
    const side = createSidechat(parent);
    expect(side).toMatchObject({ model: 'mock-model', effort: 'high' });
    expect(listSessions(null, '').some((item) => item.id === parent)).toBe(true);
    expect(newSession(null).sessionId).not.toBe(parent);
    const id = side.sessionId!;
    await setSessionModel(id, provider.id, 'other');
    await setSessionEffort(id, 'medium');
    server.enqueue(reply('使用另一个模型'));
    const { requests } = await capture(() => askSession(id, input('继续')));
    expect(requests[0]?.body).toMatchObject({ model: 'other' });
    invalidateSessions();
    expect(openSession(id)).toMatchObject({ model: 'other', effort: 'medium' });
    expect(openSession(parent)).toMatchObject({ model: 'mock-model', effort: 'high' });
    expect(createSidechat(parent)).toMatchObject({ model: 'mock-model', effort: 'high' });
  } finally {
    state.provider = provider;
  }
});

it('主对话与旁问显式使用选中的技能和 MCP，历史只显示用户原文', async () => {
  const chat = newSession(null, true);
  const id = chat.sessionId!;
  const dir = join(chat.cwd!, '.agents', 'skills', 'review');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'SKILL.md'),
    '---\nname: review\ndescription: Test skill\ndisable-model-invocation: true\n---\nSKILL_BODY_ONLY',
  );
  const ask = {
    ...input('请用 “skill:review” 和 “mcp:notes” 整理'),
    capabilities: [
      { kind: 'skill' as const, name: 'review' },
      { kind: 'mcp' as const, name: 'notes' },
    ],
  };
  server.enqueue(reply('完成'));
  const main = await capture(() => askSession(id, ask));
  expect(main.result.messages[0]).toMatchObject({
    content: ask.text,
    capabilities: ask.capabilities,
  });
  expect(sent(main.requests[0]!).at(-1)).toContain('SKILL_BODY_ONLY');
  const [part] = JSON.parse(sent(main.requests[0]!).at(-1)!);
  expect(part.text).toContain(
    'Use tool_search with server set to each requested MCP server name ["notes"]',
  );
  await openSidechat(id);
  server.enqueue(reply('旁问完成'));
  const side = await capture(() => askSidechat(id, ask));
  expect(side.result.messages[0]).toMatchObject({
    content: ask.text,
    capabilities: ask.capabilities,
  });
  expect(sent(side.requests[0]!).at(-1)).toContain('SKILL_BODY_ONLY');
  await closeSidechat(id);
  server.enqueue(reply('已重新生成'));
  const edited = await capture(() =>
    askSession(id, { ...input('只整理文字'), replaceLastUser: true }),
  );
  expect(sent(edited.requests[0]!).at(-1)).toContain('只整理文字');
  expect(edited.result.messages[0]?.capabilities).toBeUndefined();
}, 30_000);

it('旧协议的临时旁问沿用主会话的系统提示与历史，关闭即丢弃', async () => {
  const parent = newSession(null).sessionId!;
  server.enqueue(reply('main answer'));
  const main = await capture(() => askSession(parent, input('主问题')));
  const before = readFileSync(fileOf(parent), 'utf8');
  const files = sessionFiles();
  const rows = rowCount();

  expect((await openSidechat(parent)).messages).toEqual([]);
  server.enqueue(reply('side answer'));
  const side = await capture(() => askSidechat(parent, input('顺便问一下')));

  expect(side.result.messages.map((message) => message.content)).toEqual([
    '顺便问一下',
    'side answer',
  ]);
  expect(send).toHaveBeenCalledWith(
    'agent:sidechat-stream',
    expect.objectContaining({
      sessionId: parent,
      message: expect.objectContaining({
        role: 'assistant',
        startedAt: side.result.messages[1]!.startedAt,
        content: expect.stringMatching(/^s/),
      }),
    }),
  );
  // 主会话那次请求的全部消息（含系统提示）是旁问请求的前缀：提供商的前缀缓存能命中。
  const mainSent = sent(main.requests[0]!);
  expect(sent(side.requests[0]!).slice(0, mainSent.length)).toEqual(mainSent);
  expect(sent(side.requests[0]!).join('')).toContain('main answer');

  expect(readFileSync(fileOf(parent), 'utf8')).toBe(before);
  expect(sessionFiles()).toBe(files);
  expect(rowCount()).toBe(rows);
  expect(openSession(parent).messages).toHaveLength(2);

  await closeSidechat(parent);
  await expect(askSidechat(parent, input('还在吗'))).rejects.toThrow('旁问已关闭');
  expect((await openSidechat(parent)).messages).toEqual([]);
  await closeSidechat(parent);
});

it('保留旁问：成为带「旁问：」前缀的新会话，含借来的历史与旁问内容，之后各自继续', async () => {
  const parent = newSession(null).sessionId!;
  server.enqueue(reply('main answer'));
  await askSession(parent, input('主问题'));
  await openSidechat(parent);
  server.enqueue(reply('side answer'));
  await askSidechat(parent, input('旁问'));

  const kept = await keepSidechat(parent);
  expect(kept.messages.map((message) => message.content)).toEqual([
    '主问题',
    'main answer',
    '旁问',
    'side answer',
  ]);
  expect(
    state.db!.prepare('SELECT title, message_count FROM sessions WHERE id=?').get(kept.sessionId),
  ).toEqual({ title: '旁问：主问题', message_count: 2 });
  await expect(askSidechat(parent, input('还在吗'))).rejects.toThrow('旁问已关闭');

  server.enqueue(reply('kept answer'));
  expect((await askSession(kept.sessionId!, input('接着问'))).messages).toHaveLength(6);
  expect(openSession(parent).messages).toHaveLength(2);
});

it.each(['停用', '删除'] as const)('%s提供商后，已有旁问拒绝新请求并保留内容', async (action) => {
  const parent = newSession(null).sessionId!;
  server.enqueue(reply('main answer'));
  await askSession(parent, input('主问题'));
  await openSidechat(parent);
  server.enqueue(reply('side answer'));
  const before = await askSidechat(parent, input('旁问'));
  const provider = state.provider!;
  state.provider = action === '停用' ? { ...provider, enabled: false } : null;
  invalidateSessions(provider.id);
  try {
    const blocked = await capture(() =>
      expect(askSidechat(parent, input('不应发给旧服务的新内容'))).rejects.toThrow(),
    );
    expect(blocked.requests).toHaveLength(0);
    expect((await openSidechat(parent)).messages).toEqual(before.messages);
    const kept = await keepSidechat(parent);
    expect(kept.modelUnavailable).toBe(true);
    expect(kept.messages.map((message) => message.content)).toContain('side answer');
  } finally {
    state.provider = provider;
    await closeSidechat(parent);
  }
});

it('旁问支持基本会话命令（/name、/reload、/compact），改名后的空旁问不再被复用', async () => {
  const parent = newSession(null, true).sessionId!;
  server.enqueue(reply('主回答'));
  await askSession(parent, input('主问题'));

  const sideId = createSidechat(parent).sessionId!;
  await runSessionCommand(sideId, 'name', '自定义旁问');
  expect(openSession(sideId).sidechat?.title).toBe('自定义旁问');
  expect(listChildSessions(parent, 'sidechat')).toEqual([{ id: sideId, title: '自定义旁问' }]);
  expect(createSidechat(parent).sessionId).not.toBe(sideId);

  server.enqueue(reply('旁问回答'));
  await askSession(sideId, input('旁问问题'));
  await runSessionCommand(sideId, 'reload', '');
  expect(openSession(sideId).messages.map((m) => m.content)).toEqual(['旁问问题', '旁问回答']);

  server.enqueue(reply('摘要内容'));
  try {
    await runSessionCommand(sideId, 'compact', '保留结论');
  } catch (error) {
    // 借用上下文较短时 Pi 会拒绝压缩，说明命令已正确路由到该旁问实例。
    expect(String(error)).toContain('没有可压缩的内容');
  }
  expect(openSession(sideId).sidechat?.title).toBe('自定义旁问');
}, 30_000);
