import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { reply } from '../../test/mock-model';
import {
  listAgentHooks,
  registerAgentHook,
  runPostToolUseHooks,
  runPreToolUseHooks,
  type AgentHook,
} from '../hooks';
import { loadPi, openPiSession } from '../pi';
import { MockOpenAiServer, mockFrames } from './mock-openai-server';

it('按优先级顺序执行钩子，支持按工具过滤、阻断短路与异常隔离', async () => {
  const trace: string[] = [];
  const blockedEvents: Array<{ hookId: string; reason?: string }> = [];
  const scoped: AgentHook[] = [
    {
      id: 'test:late',
      priority: 300,
      preToolUse() {
        trace.push('late');
      },
    },
    {
      id: 'test:throw',
      priority: 50,
      preToolUse() {
        trace.push('throw');
        throw new Error('hook boom');
      },
    },
    {
      id: 'test:other-tool',
      priority: 60,
      tools: ['write'],
      preToolUse() {
        trace.push('other-tool');
      },
    },
    {
      id: 'test:guard',
      priority: 100,
      tools: ['edit'],
      preToolUse() {
        trace.push('guard');
        return { block: true, reason: 'denied by guard' };
      },
    },
    {
      id: 'test:blocked-observer',
      priority: 10,
      toolBlocked(ctx) {
        blockedEvents.push({ hookId: ctx.hookId, reason: ctx.reason });
      },
    },
  ];

  const outcome = await runPreToolUseHooks(
    {
      sessionId: 'sess-1',
      turnId: 'turn-1',
      kind: 'main',
      cwd: '/tmp',
      isRemote: false,
      toolName: 'edit',
      toolCallId: 'call-1',
      input: { path: 'a.ts' },
    },
    scoped,
  );

  expect(outcome).toMatchObject({ block: true, reason: 'denied by guard', hookId: 'test:guard' });
  expect(trace).toEqual(['throw', 'guard']);
  expect(blockedEvents).toEqual([{ hookId: 'test:guard', reason: 'denied by guard' }]);
});

it('postToolUse 支持串联改写结果，全局注册支持覆盖与注销', async () => {
  const disposeA = registerAgentHook({ id: 'test:global-a', priority: 250 });
  const disposeB = registerAgentHook({ id: 'test:global-a', priority: 150, tools: ['read'] });
  try {
    expect(listAgentHooks().find((item) => item.id === 'test:global-a')).toEqual({
      id: 'test:global-a',
      priority: 150,
      tools: ['read'],
    });
    // 旧 disposer 不应误删新覆盖的同名钩子。
    disposeA();
    expect(listAgentHooks().some((item) => item.id === 'test:global-a')).toBe(true);
  } finally {
    disposeB();
  }
  expect(listAgentHooks().some((item) => item.id === 'test:global-a')).toBe(false);

  const patch = await runPostToolUseHooks(
    {
      kind: 'main',
      cwd: '/tmp',
      isRemote: false,
      toolName: 'read',
      toolCallId: 'call-2',
      input: { path: 'a.ts' },
      content: [{ type: 'text', text: 'raw' }],
      details: { step: 0 },
      isError: false,
    },
    [
      {
        id: 'test:patch-1',
        priority: 100,
        postToolUse(ctx) {
          return { details: { ...(ctx.details as object), first: true } };
        },
      },
      {
        id: 'test:patch-2',
        priority: 200,
        postToolUse(ctx) {
          return { details: { ...(ctx.details as object), second: true } };
        },
      },
    ],
  );
  expect(patch).toEqual({ details: { step: 0, first: true, second: true } });
});

it('真实 Pi 会话触发注册的 LLM 与工具钩子并携带嵌套调用关联', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dela-hooks-'));
  writeFileSync(join(cwd, 'hello.txt'), 'world');
  const server = await MockOpenAiServer.start();
  const pi = await loadPi();
  const history = pi.SessionManager.inMemory(cwd);
  const llmStarts = vi.fn();
  const llmEnds = vi.fn();
  const preTools: string[] = [];
  const postTools: Array<{ name: string; parent?: string; hasDuration: boolean }> = [];
  const dispose = registerAgentHook({
    id: 'test:session-integration',
    priority: 120,
    llmRequestStart: llmStarts,
    llmRequestEnd: llmEnds,
    preToolUse(ctx) {
      preTools.push(ctx.toolName);
    },
    postToolUse(ctx) {
      postTools.push({
        name: ctx.toolName,
        parent: ctx.parentToolCallId,
        hasDuration: typeof ctx.durationMs === 'number',
      });
    },
  });

  const { session, refreshContext } = await openPiSession({
    sessionId: 'sess-hook-1',
    getTurnId: () => 'turn-hook-1',
    cwd,
    inMemory: history,
    selection: {
      provider: {
        id: 'hook-test',
        name: 'mock',
        baseUrl: server.baseUrl,
        apiKey: 'test-only',
        models: ['mock-model'],
        piProvider: null,
        enabled: true,
      },
      model: 'mock-model',
      effort: null,
    },
    appendSystemPrompt: [],
    customTools: [],
    shellPath: 'bash',
    skillPaths: [],
    disabledSkills: new Set(),
    globalSkillDirs: [],
    disabledTools: [],
  });

  try {
    const toolCallId = randomUUID();
    server.enqueue({
      kind: 'sse',
      frames: [
        mockFrames.toolCallDelta({
          index: 0,
          id: toolCallId,
          name: 'run_code',
          arguments: JSON.stringify({ code: 'return await tools.read({ path: "hello.txt" });' }),
        }),
        mockFrames.finishFrame('tool_calls'),
      ],
    });
    server.enqueue(reply('Done'));
    await refreshContext();
    await session.prompt('读取 hello.txt');
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(llmStarts).toHaveBeenCalledTimes(2);
    expect(llmEnds).toHaveBeenCalledTimes(2);
    expect(preTools).toEqual(['run_code', 'read']);
    expect(postTools).toEqual([
      { name: 'read', parent: toolCallId, hasDuration: true },
      { name: 'run_code', parent: undefined, hasDuration: true },
    ]);
  } finally {
    dispose();
    session.dispose();
    await server.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
