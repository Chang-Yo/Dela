import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AssistantMessage, Message, ToolResultMessage } from '@earendil-works/pi-ai';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '../../test/host-mock';
import { externalizeLargeToolOutput } from '../../harness';
import { askInput, reply, startMockModel, stopMockModel } from '../../test/mock-model';
import * as pi from '../pi';
import { createReplyStream, projectMessages } from '../session/projection';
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

const call = { type: 'toolCall', id: 'p', name: 'code', arguments: {} } as const;
const request: AssistantMessage = { ...assistant, content: [call], stopReason: 'toolUse' };
const result: ToolResultMessage = {
  role: 'toolResult',
  toolCallId: call.id,
  toolName: call.name,
  isError: false,
  content: [],
  timestamp: 5,
  nestedCalls: {
    complete: true,
    calls: [
      {
        id: 'p/1',
        name: 'read',
        arguments: { path: 'a' },
        status: 'error',
        error: 'missing',
        durationMs: 10,
      },
    ],
  },
};

it('并行工具分别结束，子调用在父步骤内更新，历史摘要不覆盖实时结果', async () => {
  const { session } = await ensureLive(insertSession(null));
  const messages: (AssistantMessage | ToolResultMessage)[] = [
    { ...request, content: [call, { ...call, id: 'q', name: 'ls' }] },
  ];
  const stream = createReplyStream(session, () => messages);
  const parent = { toolCallId: 'p', toolName: 'code', args: {} };
  const other = { toolCallId: 'q', toolName: 'ls', args: {} };
  const child = { parentToolCallId: 'p', toolCallId: 'p/1', toolName: 'read', args: { path: 'a' } };
  stream.trackTool({ type: 'tool_execution_start', ...parent });
  stream.trackTool({ type: 'tool_execution_start', ...other });
  expect(stream.activeTool).toBe('ls');
  stream.trackTool({ type: 'tool_execution_start', ...child });
  stream.trackTool({
    type: 'tool_execution_update',
    ...child,
    partialResult: { content: [{ type: 'text', text: 'reading' }] },
  });
  expect(stream.activeTool).toBe('read');
  expect(stream.snapshot()[0]?.toolResults?.[0]?.children).toMatchObject([
    { id: 'p/1', input: child.args, output: { text: 'reading' }, startedAt: expect.any(Number) },
  ]);
  stream.trackTool({ type: 'tool_execution_end', ...other, isError: false, result: {} });
  expect(stream.activeTool).toBe('read');
  stream.trackTool({
    type: 'tool_execution_end',
    ...child,
    isError: true,
    result: {
      content: [
        { type: 'text', text: 'file missing' },
        { type: 'image', data: 'aQ==', mimeType: 'image/png' },
      ],
    },
  });
  expect(stream.activeTool).toBe('code');
  expect(stream.update()?.toolResults?.[0]?.children?.[0]?.output).toEqual({
    text: 'file missing',
    isError: true,
  });
  stream.trackTool({ type: 'tool_execution_end', ...parent, isError: false, result: {} });
  expect(stream.activeTool).toBeUndefined();
  messages.push(result);
  expect(stream.snapshot()[0]?.toolResults).toMatchObject([
    {
      id: 'p',
      children: [
        {
          name: 'read',
          output: { text: 'file missing', isError: true, image: { data: 'aQ==' } },
          finishedAt: expect.any(Number),
        },
      ],
    },
    { id: 'q' },
  ]);
});

it.each(['sequential', 'parallel', 'identical'])(
  '同编号工具的实时输出与历史结果只显示在对应的卡片上，执行方式 %s',
  async (mode) => {
    const { session } = await ensureLive(insertSession(null));
    const id = 'call_0';
    const calls = ['A', mode === 'identical' ? 'A' : 'B'].map((path) => ({
      ...call,
      id,
      arguments: { path },
    }));
    const output = (text: string): ToolResultMessage => ({
      ...result,
      nestedCalls: undefined,
      toolCallId: id,
      content: [{ type: 'text', text }],
    });
    const messages: Message[] = [
      { role: 'user', content: 'old', timestamp: 1 },
      { ...request, content: [{ ...call, id }] },
      output('previous'),
      { role: 'user', content: 'new', timestamp: 2 },
      { ...request, content: mode === 'sequential' ? calls.slice(0, 1) : calls },
    ];
    const stream = createReplyStream(session, () => messages);
    const start = (index: number) =>
      stream.trackTool({
        type: 'tool_execution_start',
        toolCallId: id,
        toolName: call.name,
        args: calls[index]!.arguments,
      });
    const finish = (text: string) =>
      stream.trackTool({
        type: 'tool_execution_end',
        toolCallId: id,
        toolName: call.name,
        isError: false,
        result: output(text),
      });
    const update = (path: string) =>
      stream.trackTool({
        type: 'tool_execution_update',
        toolName: call.name,
        toolCallId: id,
        args: { path },
        partialResult: output('partial-' + path),
      });
    function checkCards(...expected: (string | undefined)[]) {
      const cards = stream.snapshot().at(-1)!.toolResults!;
      expect(cards.map((step) => step.input)).toEqual(
        calls.slice(0, expected.length).map((item) => item.arguments),
      );
      expect(cards.map((step) => step.output?.text)).toEqual(expected);
      expect(cards.map((step) => step.finishedAt !== undefined)).toEqual(
        expected.map((text) => !!text?.startsWith('end-')),
      );
    }
    start(0);
    if (mode === 'sequential') {
      finish('end-A');
      checkCards('end-A');
      messages.push(output('end-A'), { ...request, content: calls.slice(1) });
      start(1);
      update('B');
      checkCards('end-A', 'partial-B');
      finish('end-B');
      checkCards('end-A', 'end-B');
    } else {
      start(1);
      checkCards(undefined, undefined);
      update('B');
      const partialB = mode === 'parallel' ? 'partial-B' : undefined;
      checkCards(undefined, partialB);
      finish('end-B');
      expect(stream.activeTool).toBe(call.name);
      checkCards(undefined, partialB);
      update('A');
      const partialA = mode === 'parallel' ? 'partial-A' : undefined;
      checkCards(partialA, partialB);
      finish('end-A');
      checkCards(partialA, partialB);
      messages.push(output('end-A'));
      checkCards('end-A', partialB);
    }
    expect(stream.activeTool).toBeUndefined();
    messages.push(output('end-B'));
    checkCards('end-A', 'end-B');
    expect(stream.snapshot()[1]?.toolResults).toMatchObject([
      { input: {}, output: { text: 'previous' } },
    ]);
    expect(
      projectMessages(messages)
        .at(-1)
        ?.toolResults?.map((step) => step.output?.text),
    ).toEqual(['end-A', 'end-B']);
  },
);

it('重号子调用等待父工具按序交付结果，临时输出不会覆盖最终结果', async () => {
  const { session } = await ensureLive(insertSession(null));
  const messages: Message[] = [request];
  const stream = createReplyStream(session, () => messages);
  const parent = { toolCallId: call.id, toolName: call.name };
  const child = { parentToolCallId: call.id, toolCallId: 'p/1', toolName: 'read' };
  const paths = ['A', 'B'];
  const outputs = () =>
    stream.snapshot()[0]!.toolResults![0]!.children!.map((step) => step.output?.text);
  stream.trackTool({ type: 'tool_execution_start', ...parent, args: {} });
  for (const path of paths)
    stream.trackTool({ type: 'tool_execution_start', ...child, args: { path } });
  stream.trackTool({
    type: 'tool_execution_update',
    ...child,
    args: { path: 'B' },
    partialResult: { content: [{ type: 'text', text: 'partial-B' }] },
  });
  expect(outputs()).toEqual([undefined, 'partial-B']);
  for (const text of ['end-B', 'end-A']) {
    stream.trackTool({
      type: 'tool_execution_end',
      ...child,
      isError: false,
      result: { content: [{ type: 'text', text }] },
    });
    expect(outputs()).toEqual([undefined, 'partial-B']);
  }
  expect(stream.activeTool).toBe(call.name);
  stream.trackTool({ type: 'tool_execution_end', ...parent, isError: false, result: {} });
  messages.push({
    ...result,
    nestedCalls: undefined,
    details: {
      ptc: {
        childCalls: paths.map((path) => ({
          id: child.toolCallId,
          name: child.toolName,
          args: { path },
          outputPreview: 'end-' + path,
        })),
      },
    },
  });
  expect(outputs()).toEqual(['end-A', 'end-B']);
});

it('历史记录从 Pi 的嵌套调用和工具保存的明细还原子步骤', () => {
  const children = (message: ToolResultMessage) =>
    projectMessages([request, message])[0]?.toolResults?.[0]?.children;
  const failed = [
    { id: 'p/1', name: 'read', input: { path: 'a' }, output: { text: 'missing', isError: true } },
  ];
  expect(children(result)).toMatchObject(failed);
  expect(
    children({
      ...result,
      nestedCalls: {
        complete: false,
        calls: [{ id: 'p/1', name: 'write', arguments: {}, status: 'unfinished' }],
      },
    }),
  ).toMatchObject([{ name: 'write', output: { details: { outcomeUnknown: true } } }]);
  const interrupted = [
    { name: 'write', status: 'unknown', outcomeUnknown: true },
    { name: 'read', status: 'cancelled', outcomeUnknown: false },
  ];
  expect(children({ ...result, details: { ptc: { childCalls: interrupted } } })).toMatchObject([
    { name: 'write', output: { details: { status: 'unknown', outcomeUnknown: true } } },
    { name: 'read', output: { details: { status: 'cancelled' } } },
  ]);
  const { details } = externalizeLargeToolOutput({
    sessionId: 'nested',
    toolCallId: call.id,
    toolName: 'run_code',
    content: result.content,
    details: {
      ptc: {
        retainedFacts: ['check'],
        childCalls: [
          {
            ...interrupted[0],
            id: 'p/1',
            args: 'a'.repeat(40000),
            outputPreview: 'preview',
            durationMs: 0,
          },
          { ...interrupted[1], id: 'p/2', isError: false, error: 'x'.repeat(500) },
        ],
      },
    },
  });
  expect(details).toMatchObject({ detailsOmitted: true, ptc: { retainedFacts: ['check'] } });
  const recorded: ToolResultMessage = JSON.parse(JSON.stringify({ ...result, details }));
  expect(children(recorded)).toMatchObject([
    {
      id: 'p/1',
      name: 'write',
      input: null,
      output: { text: '', details: { status: 'unknown', outcomeUnknown: true, durationMs: 0 } },
    },
    {
      id: 'p/2',
      name: 'read',
      output: { text: 'x'.repeat(240), details: { status: 'cancelled', outcomeUnknown: false } },
    },
  ]);
  expect(
    children({ ...result, nestedCalls: result.nestedCalls!.calls } as unknown as ToolResultMessage),
  ).toMatchObject(failed);
  const calls = [
    { id: 'p/2', name: 'find', args: { pattern: '*' }, status: 'completed', outputPreview: 'a' },
  ];
  const formats = [
    { ptc: { child_calls: calls } },
    { ptc: { childCalls: calls } },
    { calls },
  ] as const;
  for (const details of formats) {
    expect(children({ ...result, nestedCalls: undefined, details })).toMatchObject([
      { id: 'p/2', name: 'find', input: { pattern: '*' }, output: { text: 'a' } },
    ]);
  }
  expect(
    children({
      ...result,
      nestedCalls: undefined,
      details: { calls: [null, { name: 'ls', status: 'ok', durationMs: 4 }] },
    }),
  ).toMatchObject([
    { id: 'p/2', name: 'ls', input: null, output: { details: { status: 'ok', durationMs: 4 } } },
  ]);
});
