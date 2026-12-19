import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '../../test/host-mock';
import { askInput, reply, startMockModel, stopMockModel } from '../../test/mock-model';
import * as pi from '../pi';
import { askSession, ensureLive, runSubagent, shutdownSessions } from '../session/run';
import {
  adoptSessionFile,
  countBranchUserMessages,
  insertSession,
  insertSubagentSession,
  preloadPi,
  row,
} from '../session/store';
import { mockFrames } from './mock-openai-server';

const root = mkdtempSync(join(tmpdir(), 'dela-bookkeeping-'));
let model: Awaited<ReturnType<typeof startMockModel>>;

vi.mock('../providers', () => ({
  llmProviders: () => [model.provider],
  usableLlmProviders: () => [model.provider],
}));
vi.mock('../environment', () => ({
  agentEnvironment: () => ({
    sessionOptions: async () => ({
      appendSystemPrompt: [],
      customTools: [],
      shellPath: 'bash',
      noDefaultSkills: true,
      skillPaths: [],
      globalSkillDirs: [],
      disabledSkills: new Set(),
      disabledTools: [],
    }),
  }),
}));

beforeAll(async () => {
  model = await startMockModel();
  provideTestHostPorts({
    database: () => model.db,
    paths: { userData: () => root, storage: () => root, home: () => root },
  });
  await preloadPi();
});

afterAll(async () => {
  await shutdownSessions(1000);
  await stopMockModel(model, root);
});

const messageCount = (id: string) =>
  model.db.prepare('SELECT message_count FROM sessions WHERE id = ?').pluck().get(id);

it('子会话自动压缩到轮次中间后仍交回本轮回复，原会话与重新登记的文件保留全部提问数', async () => {
  const parent = insertSession(null);
  const id = insertSubagentSession(parent, '整理', row(parent).cwd!);
  const { session } = await ensureLive(id);
  session.settingsManager.applyOverrides({
    compaction: { enabled: true, reserveTokens: 512, keepRecentTokens: 64 },
  });
  for (const text of ['第一问', '第二问']) {
    model.server.enqueue(reply('旧回复'));
    await runSubagent(id, text, undefined);
  }
  const before = session.messages.length;
  const final = '当前轮的最终结果。'.repeat(100);
  const answer = reply(final);
  answer.frames.push(mockFrames.usageFrame(session.model!.contextWindow - 100, 10));
  model.server.enqueue(answer);
  model.server.enqueue(reply('先前对话的摘要'));
  model.server.enqueue(reply('当前轮的摘要'));
  const result = await runSubagent(id, '整理资料。'.repeat(100), undefined);

  const history = session.sessionManager;
  expect(session.messages.length).toBeLessThan(before);
  expect(history.buildSessionContext().messages.filter((m) => m.role === 'user')).toHaveLength(0);
  expect(countBranchUserMessages(history.getBranch())).toBe(3);
  expect(result).toEqual({ status: 'completed', reply: final });
  expect(messageCount(id)).toBe(3);
  const adopted = adoptSessionFile(row(id), session.sessionFile!, '分支：');
  expect(messageCount(adopted)).toBe(3);
});

const assistant: AssistantMessage = {
  role: 'assistant',
  content: [{ type: 'text', text: '旧回复' }],
  stopReason: 'stop',
  api: 'openai-completions',
  provider: 'dela',
  model: 'mock-model',
  timestamp: 1,
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
};

it('子会话本轮没有回复时不沿用上轮的错误和正文', async () => {
  const parent = insertSession(null);
  const id = insertSubagentSession(parent, '整理', row(parent).cwd!);
  const { session } = await ensureLive(id);
  session.sessionManager.appendMessage({
    ...assistant,
    stopReason: 'error',
    errorMessage: '旧错误',
  });
  session.agent.state.messages = session.sessionManager.buildSessionContext().messages;
  vi.spyOn(session, 'prompt').mockResolvedValueOnce();
  await expect(runSubagent(id, '继续', undefined)).resolves.toEqual({
    status: 'completed',
    reply: null,
  });
});

it.each([
  ['aborted', 'stopped'],
  ['error', 'failed'],
] as const)('编辑重发并压缩后仍能识别本轮 %s 的结束状态', async (stopReason, status) => {
  const id = insertSession(null);
  const { session } = await ensureLive(id);
  const manager = session.sessionManager;
  for (const content of ['第一问', '第二问', '待替换']) {
    manager.appendMessage({ role: 'user', content, timestamp: 1 });
    manager.appendMessage(assistant);
  }
  session.agent.state.messages = manager.buildSessionContext().messages;
  vi.spyOn(session, 'prompt').mockImplementationOnce(async (content) => {
    const before = session.messages.length;
    manager.appendMessage({ role: 'user', content, timestamp: 2 });
    const kept = manager.appendMessage({ ...assistant, content: [], stopReason, timestamp: 3 });
    manager.appendCompaction('压缩摘要', kept, 1000);
    session.agent.state.messages = manager.buildSessionContext().messages;
    expect(session.messages.length).toBeLessThan(before);
  });
  const finish = vi.fn();
  await askSession(id, { ...askInput('新提问'), replaceLastUser: true }, finish);
  expect(finish).toHaveBeenCalledWith(status);
  expect(messageCount(id)).toBe(3);
});

it('同时打开同一会话只创建一个实例，失败后能重新打开', async ({ onTestFinished }) => {
  const id = insertSession(null);
  const open = vi.spyOn(pi, 'openPiSession').mockRejectedValueOnce(new Error('unavailable'));
  onTestFinished(() => open.mockRestore());
  const failed = await Promise.allSettled([ensureLive(id), ensureLive(id)]);
  expect(failed.map((item) => item.status)).toEqual(['rejected', 'rejected']);
  const [first, second] = await Promise.all([ensureLive(id), ensureLive(id)]);
  expect(first).toBe(second);
  expect(open).toHaveBeenCalledTimes(2);
});
