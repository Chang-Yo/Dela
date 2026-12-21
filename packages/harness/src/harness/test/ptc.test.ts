import { readFile, unlink } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import type { ExtensionToolContext, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { expect, it, vi } from 'vitest';
import type { HarnessToolDescriptor, PtcExecutionDetails } from '../contracts';
import { createRunCodeTool, unpackedPath } from '../ptc/run-code-tool';
import { schemaToTypeScript } from '../ptc/tool-sdk';

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

function text(value: string, isError = false) {
  return { content: [{ type: 'text' as const, text: value }], isError, details: undefined };
}

function tool(name: string, execute: ToolDefinition['execute']): HarnessToolDescriptor {
  return {
    source: 'builtin',
    definition: {
      name,
      label: name,
      description: name,
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
      } as ToolDefinition['parameters'],
      execute,
    },
  };
}

function runner(
  entries: HarnessToolDescriptor[],
  options: Partial<Parameters<typeof createRunCodeTool>[0]> = {},
) {
  return createRunCodeTool({ inlineTools: entries, getLiveTools: async () => entries, ...options });
}

async function run(
  definition: ToolDefinition,
  code: string,
  signal?: AbortSignal,
  ctx: ExtensionToolContext = undefined as never,
) {
  const result = await definition.execute(
    'outer',
    { code, timeout_ms: 3_000 },
    signal,
    undefined,
    ctx,
  );
  const block = result.content[0]!;
  if (block.type !== 'text') throw new Error('Expected text from run_code');
  return {
    text: block.text,
    isError: result.isError,
    ptc: (result.details as PtcExecutionDetails).ptc,
  };
}

it('PTC-01 并行读取 24 次，最多 16 次同时执行', async () => {
  let active = 0;
  let peak = 0;
  const batch = gate();
  const read = tool('read', async () => {
    peak = Math.max(peak, ++active);
    if (active === 16) batch.open();
    await batch.promise;
    await delay(10);
    active--;
    return text('ok');
  });
  const result = await run(
    runner([read]),
    `
    const reads = await Promise.all(Array.from({length: 24}, () => tools.read({})));
    return reads.filter(r => r.status === "complete").length;
  `,
  );
  expect(result.text).toBe('24');
  expect(peak).toBe(16);
  expect(result.ptc.childCalls).toHaveLength(24);
});

it('PTC-02 写入等待前面所有读操作结束，后面的读操作不能越过写入', async () => {
  const events: string[] = [];
  const execute: ToolDefinition['execute'] = async (_id, { path }: { path: string }) => {
    events.push(`start ${path}`);
    await delay(path === 'A' ? 40 : 10);
    events.push(`end ${path}`);
    return text(path);
  };
  const definition = runner([tool('read', execute), tool('write', execute)]);
  const result = await run(
    definition,
    `
    return await Promise.all([
      tools.read({path:'A'}), tools.read({path:'B'}), tools.write({path:'C'}), tools.read({path:'D'})
    ]);
  `,
  );
  expect(result.isError).toBe(false);
  expect(events.slice(0, 2)).toEqual(['start A', 'start B']);
  expect(events.slice(2, 4).sort()).toEqual(['end A', 'end B']);
  expect(events.slice(4)).toEqual(['start C', 'end C', 'start D', 'end D']);
});

it('PTC-03 Promise.all 同时返回成功、失败和抛错的读取，保留失败事实', async () => {
  const read = tool('read', async (_id, { path }: { path: string }) => {
    if (path === 'missing') return text('missing file', true);
    if (path === 'blocked') throw new Error('blocked');
    return text('1\tfirst\n2\tsecond');
  });
  const result = await run(
    runner([read]),
    `
    const batch = await Promise.all(['left','missing','blocked','right'].map(path => tools.read({path})));
    return batch.map(r => r.isError ? r.error.message : r.data.content);
  `,
  );
  expect(result.isError).toBe(false);
  expect(JSON.parse(result.text.split('</execution_facts>\n').at(-1)!)).toEqual([
    'first\nsecond',
    'missing file',
    'blocked',
    'first\nsecond',
  ]);
  expect(result.ptc.childCalls.map((c) => c.status)).toEqual([
    'completed',
    'failed',
    'failed',
    'completed',
  ]);
  expect(result.ptc.retainedFacts).toHaveLength(2);
});

it('没有 Pi 调用上下文时仍按完整声明校验脚本参数', async () => {
  const execute = vi.fn(async () => text('ok'));
  const entry = tool('read', execute);
  entry.definition.parameters = {
    type: 'object',
    properties: { count: { type: 'integer', multipleOf: 2 } },
  } as ToolDefinition['parameters'];
  const result = await run(runner([entry]), 'return (await tools.read({count:3})).isError');
  expect(result.ptc.childCalls[0]?.status).toBe('failed');
  expect(execute).not.toHaveBeenCalled();
});

it('断开的内联工具返回独立错误，不会中断同批的读取', async () => {
  const read = tool('read', async () => text('ok'));
  const offline = tool('offline', vi.fn());
  const result = await run(
    runner([read, offline], { getLiveTools: async () => [read] }),
    'const [a,b] = await Promise.all([tools.offline({}),tools.read({})]); return [a.error.code,b.output]',
  );
  expect(result.isError).toBe(false);
  expect(JSON.parse(result.text.split('</execution_facts>\n').at(-1)!)).toEqual([
    'PTC_TOOL_UNAVAILABLE',
    'ok',
  ]);
  expect(result.ptc.childCalls[0]).toMatchObject({ status: 'failed', name: 'offline' });
  expect(result.ptc.retainedFacts).toHaveLength(1);
});

it('断线工具也消耗调用次数，第 101 次报告上限', async () => {
  const result = await run(
    runner([tool('offline', vi.fn())], { getLiveTools: async () => [] }),
    `const calls = await Promise.all(Array.from({length: 101}, () => tools.offline({})));
    return calls.slice(-2).map(call => call.error.code);`,
  );
  expect(JSON.parse(result.text.split('</execution_facts>\n').at(-1)!)).toEqual([
    'PTC_TOOL_UNAVAILABLE',
    'PTC_TOOL_CALL_LIMIT_EXCEEDED',
  ]);
});

it('PTC-04 从第 101 次开始返回调用上限错误，不再执行目标', async () => {
  const execute = vi.fn(async () => text('ok'));
  const result = await run(
    runner([tool('read', execute)]),
    `
    const errors = [];
    for (let i=1; i<=105; i++) {
      const r = await tools.read({});
      if (r.isError) errors.push([i, r.status, r.error.code, r.error.retryable]);
    }
    return errors;
  `,
  );
  expect(execute).toHaveBeenCalledTimes(100);
  expect(JSON.parse(result.text.split('</execution_facts>\n').at(-1)!)).toEqual(
    [101, 102, 103, 104, 105].map((i) => [i, 'failed', 'PTC_TOOL_CALL_LIMIT_EXCEEDED', false]),
  );
});

it('PTC-05 Worker 中的死循环命中计算时限，Node 仍能执行下一段脚本', async () => {
  const definition = runner([], { maxJsComputeMs: 150 });
  const result = await run(definition, 'while (true) {}');
  expect(result.isError).toBe(true);
  expect(result.text).toContain('PTC_COMPUTE_TIMEOUT');
  expect((await run(definition, 'return 42')).text).toBe('42');
});

it('PTC-06 等待工具 400ms 不消耗 150ms 计算预算', async () => {
  const slowRead = tool('slowRead', async () => {
    await delay(400);
    return text('done');
  });
  const result = await run(
    runner([slowRead], { maxJsComputeMs: 150 }),
    'return (await tools.slowRead({})).output',
  );
  expect(result.text).toBe('done');
  expect(result.isError).toBe(false);
});

it('发出读取后继续执行的死循环仍受计算时限约束', async () => {
  const read = tool('read', async (_id, _input, signal) => {
    await delay(2_000, undefined, { signal });
    return text('done');
  });
  const result = await run(
    runner([read], { maxJsComputeMs: 150 }),
    'tools.read({}); while (true) {}',
  );
  expect(result.text).toContain('PTC_COMPUTE_TIMEOUT');
  expect(result.ptc.childCalls[0]?.status).toBe('cancelled');
});

it('PTC-07 大于 200 KiB 的 JSON 保留结构、数组首尾和完整文件', async () => {
  const result = await run(
    runner([]),
    `
    return { message: "查".repeat(70_000), items: Array.from({length:20_000}, (_,i) => i) };
  `,
  );
  const path = result.ptc.fullOutputPath!;
  expect(path).toBeTruthy();
  try {
    expect(Buffer.byteLength(result.text)).toBeLessThanOrEqual(64 * 1024);
    expect(result.text).toContain(path);
    const preview = JSON.parse(
      result.text.split('</execution_facts>\n').at(-1)!.split('\n[Full return')[0]!,
    );
    expect(preview.message).toMatch(/^查+…$/);
    expect(preview.items[0]).toBe(0);
    expect(preview.items.at(-1)).toBe(19_999);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
      message: '查'.repeat(70_000),
      items: Array.from({ length: 20_000 }, (_, i) => i),
    });
  } finally {
    await unlink(path);
  }
});

it('PTC-08 中断写入会保留结果未知的警告，队列里剩余的读取被取消', async () => {
  const started = gate();
  const controller = new AbortController();
  let aborted = false;
  const write = tool('write', async (_id, _args, signal) => {
    started.open();
    await new Promise<void>((resolve) =>
      signal!.addEventListener(
        'abort',
        () => {
          aborted = true;
          resolve();
        },
        { once: true },
      ),
    );
    return text('finished');
  });
  const read = vi.fn(async () => text('read'));
  const observeTool = vi.fn();
  const pending = run(
    runner([write, tool('read', read)], { observeTool }),
    'await Promise.all([tools.write({}),tools.read({})])',
    controller.signal,
  );
  await started.promise;
  controller.abort();
  const result = await pending;
  expect(result.isError).toBe(true);
  expect(result.ptc.childCalls[0]).toMatchObject({ status: 'unknown', outcomeUnknown: true });
  expect(result.ptc.retainedFacts.join('\n')).toContain('outcome_unknown');
  expect(result.text).toContain('outcome_unknown');
  expect(aborted).toBe(true);
  expect(read).not.toHaveBeenCalled();
  // 中断可能发生在 Worker 发出第二个调用之前，仅统计到达宿主的调用。
  expect(observeTool).toHaveBeenCalledTimes(result.ptc.childCalls.length);
  expect(observeTool).toHaveBeenCalledWith(
    expect.objectContaining({ toolName: 'write', outcomeUnknown: true }),
  );
  for (const [event] of observeTool.mock.calls) expect(event.aborted).toBe(true);
});

it('Worker 和 WASM 使用解包路径，开发目录保持原样', () => {
  expect(unpackedPath('C:\\app.asar\\runtime\\worker.js')).toBe(
    'C:\\app.asar.unpacked\\runtime\\worker.js',
  );
  expect(unpackedPath('/resources/app.asar/quickjs.wasm')).toBe(
    '/resources/app.asar.unpacked/quickjs.wasm',
  );
  expect(unpackedPath('/app.asar.unpacked/worker.js')).toBe('/app.asar.unpacked/worker.js');
});

it('工具声明只解析本地引用，支持转义的键名和常量', () => {
  const $defs = { 'a/b~ c': { const: false } };
  expect(schemaToTypeScript({ $defs, $ref: '#/$defs/a~1b~0%20c' })).toBe('false');
  expect(schemaToTypeScript({ $defs, $ref: '#/$defs/%zz' })).toBe('unknown');
  expect(schemaToTypeScript({ $ref: 'https://invalid.example/schema' })).toBe('unknown');
});

it('工具声明展开引用、联合和交集，在递归处停止', () => {
  const type = schemaToTypeScript({
    $defs: {
      row: {
        type: 'object',
        required: ['key'],
        properties: {
          key: { enum: ['A', 'B'] },
          next: { $ref: '#/$defs/row' },
        },
      },
    },
    allOf: [
      { $ref: '#/$defs/row' },
      {
        type: 'object',
        properties: {
          values: { type: 'array', items: { anyOf: [{ type: 'integer' }, { type: 'null' }] } },
        },
      },
    ],
  });
  expect(type).toContain('key: "A" | "B"');
  expect(type).toContain('next?: unknown');
  expect(type).toContain(' & ');
  expect(type).toContain('values?: Array<number | null>');
});

it('延迟工具可由 Pi 执行，重新检查当前权限，顶层工具只能直接调用', async () => {
  const execute = vi.fn(async () => text('unexpected'));
  const deferred = tool('mcp__test__get', execute);
  deferred.definition.parameters = {
    type: 'object',
    properties: { count: { type: 'integer' } },
  } as ToolDefinition['parameters'];
  const live = [deferred];
  const definition = runner([], { getLiveTools: async () => live });
  const executeTool = vi.fn(async () => {
    live.pop();
    return {
      toolCall: { id: 'outer/7' },
      result: { ...text('text'), structuredContent: { value: 42 } },
      isError: false,
    };
  });
  expect(definition.description).not.toContain('mcp__test__get');
  const result = await run(
    definition,
    `
    const first = await tools['mcp__test__get']({count:"42"});
    const disabled = await tools['mcp__test__get']({});
    try { await tools.task({}); } catch (e) {
      return [first.data.value, disabled.error.code, e.message];
    }
  `,
    undefined,
    { executeTool } as never,
  );
  expect(executeTool).toHaveBeenCalledExactlyOnceWith(
    'mcp__test__get',
    { count: 42 },
    { signal: expect.any(AbortSignal) },
  );
  expect(execute).not.toHaveBeenCalled();
  expect(result.ptc.childCalls[0]?.id).toBe('outer/7');
  expect(JSON.parse(result.text.split('</execution_facts>\n').at(-1)!)).toEqual([
    42,
    'PTC_TOOL_UNAVAILABLE',
    expect.stringContaining('top-level'),
  ]);
});

it('脚本返回成功也保留命令退出码和工具错误，限制控制台字节', async () => {
  const bash = tool('bash', async () => ({
    ...text('denied', true),
    structuredContent: { exit_code: 9 },
  }));
  const result = await run(
    runner([bash]),
    `await tools.bash({}); console.log("测".repeat(20000)); return {ok:true};`,
  );
  const path = result.ptc.fullOutputPath!;
  try {
    const saved = await readFile(path, 'utf8');
    expect(saved).toContain('code 9');
    expect(saved).toContain('测'.repeat(20_000));
    expect(saved).toContain('"ok": true');
  } finally {
    await unlink(path);
  }
  expect(result.text).toContain('code 9');
  expect(result.text).toContain('denied');
  expect(
    Buffer.byteLength(result.text.split('<console_output>\n')[1]!.split('\n</console_output>')[0]!),
  ).toBeLessThanOrEqual(16 * 1024);
});

it('只从当前分支读取存储，脚本失败时不提交写入', async () => {
  const appendEntry = vi.fn();
  const definition = runner([], { appendEntry });
  const ctx = {
    sessionManager: {
      getBranch: () => [
        { type: 'custom', customType: 'other', data: { set: { unrelated: true }, delete: [] } },
        {
          type: 'custom',
          customType: 'dela-ptc-store',
          data: { set: { n: 41, old: true }, delete: [] },
        },
        { type: 'custom', customType: 'dela-ptc-store', data: { set: {}, delete: ['old'] } },
      ],
    },
  } as never;
  await run(definition, 'store("n", 100); throw Error("fail");', undefined, ctx);
  const result = await run(
    definition,
    'store("n",load("n")+1); return [load("old"), load("unrelated"), load("n")];',
    undefined,
    ctx,
  );
  expect(appendEntry).toHaveBeenCalledExactlyOnceWith('dela-ptc-store', {
    set: { n: 42 },
    delete: [],
  });
  expect(JSON.parse(result.text.split('</execution_facts>\n').at(-1)!)).toEqual([null, null, 42]);
});
