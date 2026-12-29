import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { registerBuiltinTool } from '../../capabilities/tools';
import * as web from '../../capabilities/web-search';
import { provideTestHostPorts } from '../../test/host-mock';
import { agentEnvironment } from '../environment';
import { reply, startMockModel, stopMockModel, toolCall } from '../../test/mock-model';
import { loadPi, openPiSession } from '../pi';
import { BASH_OUTPUT_LIMIT, bashOutputPreview } from '../program-tools';
import { createReplyStream, projectMessages } from '../session/projection';

it('旧会话恢复与搜索 200 个 MCP 工具均不扩大顶层声明，子调用可独立失败和取消', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dela-program-'));
  const mock = await startMockModel();
  const { server, provider } = mock;
  const pi = await loadPi();
  const history = pi.SessionManager.inMemory(cwd);
  const parameters = pi.createReadToolDefinition(cwd).parameters;
  history.appendMessage({
    role: 'system',
    content: '',
    timestamp: 1,
    sections: { preamble: 'old' },
    toolsAdded: [{ name: 'read', description: 'OLD_SCHEMA', parameters }],
  });
  history.appendMessage({ role: 'user', content: '旧问题', timestamp: 2 });
  let start!: () => void;
  let cancel!: () => void;
  const started = new Promise<void>((resolve) => (start = resolve));
  const cancelled = new Promise<void>((resolve) => (cancel = resolve));
  const tools = Array.from({ length: 200 }, (_, i): ToolDefinition => ({
    name: 'mcp__notes__item_' + String(i).padStart(3, '0'),
    label: 'item',
    namespace: { name: 'notes' },
    description: 'DEFERRED_DESCRIPTION ' + i,
    parameters,
    async execute(_id, { path }: { path: string }, signal) {
      if (path === 'wait') {
        start();
        signal!.addEventListener('abort', cancel, { once: true });
        await cancelled;
      }
      return { content: [{ type: 'text', text: 'PRIVATE_PAYLOAD' }], details: undefined };
    },
  }));
  const { session, refreshContext } = await openPiSession({
    cwd,
    inMemory: history,
    selection: { provider, model: 'mock-model', effort: null },
    appendSystemPrompt: [],
    customTools: tools,
    shellPath: 'bash',
    noDefaultSkills: true,
    skillPaths: [],
    globalSkillDirs: [],
    disabledSkills: new Set(),
    disabledTools: ['grep', 'mcp__notes__item_001'],
  });
  try {
    await refreshContext();
    server.enqueue(toolCall('tool_search', { server: 'notes', limit: 1 }));
    server.enqueue(toolCall('tool_search', { server: 'notes', limit: 1, offset: 1 }));
    server.enqueue(toolCall('tool_search', { query: 'mcp__notes__item_199' }));
    server.enqueue(
      toolCall('run_code', {
        code: `
      const results = await Promise.allSettled([
        tools.read({path:"missing.txt"}),
        tools.mcp__notes__item_199({path:"notes"}),
      ]);
      return [results[0].status,results[1].value.length,ALL_TOOLS.some(t=>t.name==='grep')];
    `,
      }),
    );
    server.enqueue(reply('已完成'));
    await session.prompt('按需读取');
    const first = JSON.stringify(server.requests[0]!.body);
    expect(first).toContain('MCP servers');
    expect(first).toContain('notes');
    expect(first).not.toMatch(/OLD_SCHEMA|DEFERRED_DESCRIPTION|mcp__notes__/);
    const calls = session.messages.filter((m) => m.role === 'toolResult');
    const result = (index: number) =>
      calls[index]!.content.map((part) => (part.type === 'text' ? part.text : '')).join('');
    expect(JSON.parse(result(0))).toMatchObject({
      results: [{ name: 'mcp__notes__item_000' }],
      nextOffset: 1,
    });
    expect(JSON.parse(result(1))).toMatchObject({
      results: [{ name: 'mcp__notes__item_002' }],
      nextOffset: 2,
    });
    expect(JSON.parse(result(2))).toMatchObject({
      results: [
        {
          name: 'mcp__notes__item_199',
          parameters: { required: ['path'] },
          call: 'await tools.mcp__notes__item_199(args)',
        },
      ],
    });
    expect(result(3)).toContain('["rejected",15,false]');
    expect(calls[3]).toMatchObject({
      nestedCalls: {
        calls: [
          { name: 'read', status: 'error' },
          { name: 'mcp__notes__item_199', status: 'ok' },
        ],
      },
    });
    const displayed = projectMessages(session.messages)
      .at(-1)
      ?.parts?.flatMap((part) => (part.type === 'tools' ? part.results : []));
    expect(displayed?.slice(-2)).toMatchObject([
      { name: 'read', output: { isError: true } },
      { name: 'mcp__notes__item_199', finishedAt: expect.any(Number) },
    ]);
    expect(JSON.stringify(displayed)).not.toContain('PRIVATE_PAYLOAD');
    for (const req of server.requests) {
      const body = req.body as { tools: { function: { name: string } }[] };
      expect(body.tools.map((t) => t.function.name).sort()).toEqual([
        'read_skills',
        'run_code',
        'tool_search',
      ]);
      expect(body.tools).toEqual((server.requests[0]!.body as typeof body).tools);
      expect(JSON.stringify(body)).not.toMatch(/OLD_SCHEMA|PRIVATE_PAYLOAD/);
    }
    server.enqueue(toolCall('mcp__notes__item_199', { path: 'no-direct-call' }));
    server.enqueue(reply('改用程序'));
    await session.prompt('直接调用');
    expect(session.messages.findLast((m) => m.role === 'toolResult')).toMatchObject({
      isError: true,
    });
    server.enqueue(
      toolCall('run_code', { code: 'return await tools.mcp__notes__item_199({path:"wait"})' }),
    );
    const turn = session.prompt('取消程序');
    await started;
    await session.abort();
    await cancelled;
    await turn;
  } finally {
    session.dispose();
    await stopMockModel(mock, cwd);
  }
}, 20000);

it('并行搜索的来源按调用保留，执行中和回放一致，摘要留在程序内', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dela-program-search-'));
  const mock = await startMockModel();
  const { server, db, provider } = mock;
  provideTestHostPorts({ paths: { userData: () => cwd, home: () => cwd }, database: () => db });
  const history = (await loadPi()).SessionManager.inMemory(cwd);
  const { session, refreshContext } = await openPiSession({
    ...(await agentEnvironment().sessionOptions(null, cwd)),
    disabledTools: [],
    cwd,
    inMemory: history,
    selection: { provider, model: 'mock-model', effort: null },
  });
  const source = (query: string) => ({ title: query, url: 'https://example.org/' + query });
  const search = vi.spyOn(web, 'webSearch').mockImplementation(async (query) => ({
    query,
    provider: 'brave',
    results: [{ ...source(query), snippet: 'PRIVATE_SNIPPET' }],
  }));
  try {
    await refreshContext();
    const stream = createReplyStream(session, () => session.messages);
    const live = new Map<string, string | undefined>();
    session.subscribe((event) => {
      stream.trackTool(event);
      if (event.type !== 'tool_execution_end' || event.toolName !== 'web_search') return;
      const part = stream.update(true)?.parts?.at(-1);
      if (part?.type === 'tools')
        live.set(
          event.toolCallId,
          part.results.find((r) => r.id === event.toolCallId)?.output?.text,
        );
    });
    server.enqueue(
      toolCall('run_code', {
        code: 'const pages = await Promise.all(["a","b"].map(query => tools.web_search({query}))); return pages.length;',
      }),
    );
    server.enqueue(reply('完成'));
    await session.prompt('搜索');
    const saved = projectMessages(history.buildSessionProjection().messages).at(-1);
    const actions = saved?.parts?.flatMap((part) => (part.type === 'tools' ? part.results : []));
    expect(actions).toHaveLength(2);
    for (const action of actions!) {
      const { query } = action.input as { query: string };
      expect(action.output?.text).toEqual(live.get(action.id));
      expect(JSON.parse(action.output!.text)).toEqual({ query, results: [source(query)] });
    }
    expect(JSON.stringify(server.requests)).not.toContain('example.org/');
    expect(JSON.stringify(saved)).not.toContain('PRIVATE_SNIPPET');
  } finally {
    search.mockRestore();
    session.dispose();
    await stopMockModel(mock, cwd);
  }
}, 20000);

it('程序从工作区结果里挑选图片，工具的其余内容留在程序内', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dela-program-image-'));
  const mock = await startMockModel();
  const { server, db, provider } = mock;
  provideTestHostPorts({ paths: { userData: () => cwd, home: () => cwd }, database: () => db });
  const data =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAxkAAAAASUVORK5CYII=';
  registerBuiltinTool({
    name: 'read_test_resource',
    label: '测试资源',
    description: 'Read a resource',
    domain: 'test',
    domainLabel: '测试',
    schema: z.object({}),
    execute: () => ({ text: 'UNSELECTED', images: [{ dataUrl: 'data:image/png;base64,' + data }] }),
  });
  const { session, refreshContext } = await openPiSession({
    ...(await agentEnvironment().sessionOptions(null, cwd)),
    cwd,
    inMemory: (await loadPi()).SessionManager.inMemory(cwd),
    selection: { provider, model: 'mock-model', effort: null },
  });
  try {
    await refreshContext();
    server.enqueue(
      toolCall('run_code', {
        code: `
      const resource = await tools.read_test_resource({});
      image(resource.images[0].dataUrl);
      const chats = await tools.session_search({});
      return [Array.isArray(chats),ALL_TOOLS.some(t => t.name==='browser_read' || t.name==='read_document')];
    `,
      }),
    );
    server.enqueue(reply('完成'));
    await session.prompt('显示图片');
    const result = session.messages.find((m) => m.role === 'toolResult');
    expect(result?.isError).toBe(false);
    expect(result?.content).toContainEqual({ type: 'image', mimeType: 'image/png', data });
    expect(JSON.stringify(result?.content)).toContain('[true,false]');
    expect(JSON.stringify(server.requests)).not.toContain('UNSELECTED');
  } finally {
    session.dispose();
    await stopMockModel(mock, cwd);
  }
}, 30000);

it('bashOutputPreview 跳过空输出与后台回执，换行归一化，超长保留头尾退出码', () => {
  expect(bashOutputPreview([{ type: 'text', text: '(no output)\n' }], false)).toBeUndefined();
  expect(
    bashOutputPreview([{ type: 'text', text: 'Started background task' }], false, {
      background: true,
    }),
  ).toBeUndefined();
  expect(bashOutputPreview([{ type: 'text', text: 'a\r\nb\r\n' }], false)).toBe('a\nb');
  const longText = `HEAD\n${'x'.repeat(BASH_OUTPUT_LIMIT + 500)}\nCommand exited with code 7`;
  const preview = bashOutputPreview([{ type: 'text', text: longText }], true)!;
  expect(preview.startsWith('HEAD\n')).toBe(true);
  expect(preview).toContain('…（已省略');
  expect(preview.endsWith('Command exited with code 7')).toBe(true);
});

it('run_code 内的 bash 输出在流式与回放中保持一致，失败保留尾部退出码且不回灌模型', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dela-program-bash-'));
  const mock = await startMockModel();
  const { server, provider } = mock;
  const pi = await loadPi();
  const history = pi.SessionManager.inMemory(cwd);
  const longFailBody = `START\n${'z'.repeat(BASH_OUTPUT_LIMIT + 400)}\nCommand exited with code 7`;
  const mockBash: ToolDefinition = {
    name: 'bash',
    label: 'bash',
    description: 'Run bash',
    parameters: z.toJSONSchema(z.object({ command: z.string() }), {
      io: 'input',
    }) as ToolDefinition['parameters'],
    outputSchema: z.toJSONSchema(
      z.object({ output: z.string(), exit_code: z.number(), truncated: z.boolean() }),
      { io: 'input' },
    ) as ToolDefinition['parameters'],
    async execute(_id, { command }: { command: string }, _signal, onUpdate) {
      if (command === 'ok') {
        onUpdate?.({ content: [{ type: 'text', text: 'PARTIAL_LINE' }], details: undefined });
        return {
          content: [{ type: 'text', text: 'PRIVATE_STDOUT\nline-2\n' }],
          structuredContent: { output: 'PRIVATE_STDOUT\nline-2\n', exit_code: 0, truncated: false },
          details: undefined,
        };
      }
      return {
        content: [{ type: 'text', text: longFailBody }],
        structuredContent: { output: longFailBody, exit_code: 7, truncated: false },
        details: undefined,
        isError: true,
      };
    },
  };
  const { session, refreshContext } = await openPiSession({
    cwd,
    inMemory: history,
    selection: { provider, model: 'mock-model', effort: null },
    appendSystemPrompt: [],
    customTools: [mockBash],
    shellPath: 'bash',
    noDefaultSkills: true,
    skillPaths: [],
    globalSkillDirs: [],
    disabledSkills: new Set(),
    disabledTools: [],
  });
  try {
    await refreshContext();
    const stream = createReplyStream(session, () => session.messages);
    const liveOutputs = new Map<string, { text?: string; isError?: boolean }>();
    const streamingSeen: string[] = [];
    session.subscribe((event) => {
      stream.trackTool(event);
      if (event.type === 'tool_execution_update' && event.toolName === 'bash') {
        const part = stream.update(true)?.parts?.at(-1);
        if (part?.type === 'tools') {
          const text = part.results.find((r) => r.id === event.toolCallId)?.output?.text;
          if (text) streamingSeen.push(text);
        }
      }
      if (event.type !== 'tool_execution_end' || event.toolName !== 'bash') return;
      const part = stream.update(true)?.parts?.at(-1);
      if (part?.type === 'tools') {
        const found = part.results.find((r) => r.id === event.toolCallId);
        liveOutputs.set(event.toolCallId, {
          text: found?.output?.text,
          isError: found?.output?.isError,
        });
      }
    });
    server.enqueue(
      toolCall('run_code', {
        code: 'await tools.bash({command:"ok"}); await tools.bash({command:"fail"}); return "done";',
      }),
    );
    server.enqueue(reply('完成'));
    await session.prompt('运行命令');

    expect(streamingSeen).toContain('PARTIAL_LINE');
    const saved = projectMessages(history.buildSessionProjection().messages).at(-1);
    const actions = saved?.parts?.flatMap((part) => (part.type === 'tools' ? part.results : []));
    expect(actions).toHaveLength(2);

    const [okAction, failAction] = actions!;
    expect(okAction?.output?.text).toBe('PRIVATE_STDOUT\nline-2');
    expect(okAction?.output?.text).toBe(liveOutputs.get(okAction!.id)?.text);
    expect(okAction?.output?.isError).toBeUndefined();

    expect(failAction?.output?.isError).toBe(true);
    expect(failAction?.output?.text).toBe(liveOutputs.get(failAction!.id)?.text);
    expect(failAction?.output?.text?.startsWith('START\n')).toBe(true);
    expect(failAction?.output?.text?.endsWith('Command exited with code 7')).toBe(true);

    expect(JSON.stringify(server.requests)).not.toContain('PRIVATE_STDOUT');
  } finally {
    session.dispose();
    await stopMockModel(mock, cwd);
  }
}, 20000);
