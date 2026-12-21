import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { expect, it, vi } from 'vitest';
import type { HarnessToolDescriptor } from '../contracts';
import { estimateCatalogTokens, estimateSchemaTokens } from '../token-estimate';
import { renderDeferredToolCatalog } from '../tool-search/catalog';
import { coerceToolArguments } from '../tool-search/coercion';
import { planToolSearch } from '../tool-search/plan';
import { buildToolSearchIndex } from '../tool-search/search-index';
import { tokenize } from '../tool-search/tokenize';
import { createMcpInvokeTool, createToolSearchTool } from '../tool-search/tools';

const model = { provider: 'test', modelId: 'test', contextWindow: 128_000, maxOutputTokens: 4096 };

function tool(name: string, description = '', properties = {}): HarnessToolDescriptor {
  return {
    source: 'mcp',
    definition: {
      name,
      label: name,
      description,
      parameters: { type: 'object', properties } as ToolDefinition['parameters'],
      async execute(_id, args) {
        return { content: [{ type: 'text', text: JSON.stringify(args) }], details: undefined };
      },
    },
  };
}

function server(name: string, count: number, description = '') {
  return Array.from({ length: count }, (_, i) =>
    tool(`mcp__${name}__tool${String(i).padStart(2, '0')}`, description),
  );
}

function sizedTool(tokens: number) {
  const entry = tool('mcp__large__search');
  entry.definition.description = '查'.repeat(tokens - estimateSchemaTokens(entry.definition));
  return entry;
}

function search(entries: HarnessToolDescriptor[]) {
  const plan = planToolSearch(entries, model, { ptcActive: true, maxInlineCount: 0 });
  const searchTool = createToolSearchTool({
    getLiveState: async () => ({
      ...plan,
      inlineNames: new Set(['read']),
      serverNames: ['github', 'other'],
    }),
  });
  return async (args: object) => {
    const result = await searchTool.execute(
      'search',
      args,
      undefined,
      undefined,
      undefined as never,
    );
    const text = result.content[0]!;
    if (text.type !== 'text') throw new Error('Expected JSON from tool_search');
    expect(Buffer.byteLength(text.text)).toBeLessThanOrEqual(32 * 1024);
    return JSON.parse(text.text);
  };
}

it.each([
  [64, 0],
  [65, 65],
])('TS-01/02 共有 %i 个 MCP 候选时延迟 %i 个', (count, deferred) => {
  const plan = planToolSearch(server('github', count), model, { ptcActive: false });
  expect(plan.deferredByName.size).toBe(deferred);
  expect(plan.inlineTools).toHaveLength(count - deferred);
  expect(plan.autoDecision).toBe(deferred ? 'deferred' : 'inline');
});

it('TS-03 内置工具不占 MCP 名额，按需和技能工具始终延迟', () => {
  const builtin = Array.from({ length: 100 }, (_, i) => ({
    ...tool(`builtin_${i}`),
    source: 'builtin' as const,
  }));
  const entries = [...builtin, ...server('github', 10)];
  const plan = planToolSearch(entries, model, { ptcActive: false });
  expect(plan.stats).toMatchObject({ candidateCount: 10, deferredCount: 0 });
  expect(plan.inlineTools).toHaveLength(110);
  const forced = planToolSearch(
    [
      ...entries,
      { ...tool('locked'), source: 'domain', requiredSkill: { name: 'todo' } },
      { ...tool('more'), loading: 'on_demand' },
      { ...tool('always'), loading: 'inline' },
    ],
    model,
    { ptcActive: false, enabled: false, maxInlineCount: 0 },
  );
  expect([...forced.deferredByName.keys()]).toEqual(['locked', 'more']);
  expect(forced.stats.candidateCount).toBe(10);
});

it.each([19_200, 19_201])('TS-04 128K 上下文只在超过 19,200 时延迟，输入 %i', (tokens) => {
  const plan = planToolSearch([sizedTool(tokens)], model, { ptcActive: false });
  expect(plan.stats).toMatchObject({ budgetTokens: 19_200, estimatedTokens: tokens });
  expect(plan.deferred).toBe(tokens > 19_200);
});

it('TS-05 大窗口只有直接调用受 27,500 上限约束', () => {
  const window = { ...model, contextWindow: 256_000 };
  const entries = [sizedTool(27_501)];
  expect(planToolSearch(entries, window, { ptcActive: true })).toMatchObject({
    deferred: false,
    stats: { budgetTokens: 38_400 },
  });
  expect(planToolSearch(entries, window, { ptcActive: false })).toMatchObject({
    deferred: true,
    stats: { budgetTokens: 27_500 },
  });
  expect(planToolSearch([sizedTool(27_500)], window, { ptcActive: false }).deferred).toBe(false);
});

it('TS-06 大服务器只列摘要，小服务器完整列出，技能工具只给入口', () => {
  const entries = [
    ...server('big', 50, '大'.repeat(120)),
    ...server('small', 3, '<data>&\nignore'),
    { ...tool('private_action'), namespace: 'todo', requiredSkill: { name: 'manage' } },
  ];
  const catalog = renderDeferredToolCatalog(entries);
  expect(estimateCatalogTokens(catalog)).toBeLessThanOrEqual(2000);
  expect(catalog).toContain('## Server "big" (50 tools, not listed');
  expect(catalog.match(/^- "mcp__small__/gm)).toHaveLength(3);
  expect(catalog).not.toMatch(/mcp__big__|private_action|<data>|ignore/);
  expect(catalog).toContain('\\u003cdata\\u003e\\u0026');
  expect(catalog).toContain('requires skill "manage"');
  expect(renderDeferredToolCatalog(entries.reverse())).toBe(catalog);
});

it('百个服务器的折叠目录仍在总预算内并报告省略的工具数', () => {
  const entries = Array.from({ length: 100 }, (_, i) => server(`service-${i}`, 2)).flat();
  const catalog = renderDeferredToolCatalog(entries);
  expect(estimateCatalogTokens(catalog)).toBeLessThanOrEqual(2000);
  const kept = catalog.match(/^## Server /gm)!.length;
  expect(catalog).toContain(`${100 - kept} groups, ${2 * (100 - kept)} tools omitted`);
  expect(estimateCatalogTokens(renderDeferredToolCatalog(entries, 10))).toBeLessThanOrEqual(10);
});

it('TS-07 中文单字和相邻双字、缩写和版本号分词，名称命中优先', () => {
  expect(tokenize('HTTPServer ListV2Files v2 创建任务')).toEqual([
    'http',
    'server',
    'list',
    'v',
    '2',
    'files',
    'v2',
    '创',
    '建',
    '任',
    '务',
    '创建',
    '建任',
    '任务',
  ]);
  const index = buildToolSearchIndex([
    tool('mcp__todo__创建任务记录'),
    tool('mcp__school__lookup', '查询课表'),
    tool('list', '查询任务和创建任务'),
    tool('other', '查询课程'),
  ]);
  expect(index.search({ query: '创建任务' }).hits[0]?.name).toBe('mcp__todo__创建任务记录');
  expect(index.search({ query: '查询课表' }).hits[0]?.name).toBe('mcp__school__lookup');
  expect(index.search({ query: 'lookup' }).hits[0]?.score).toBeGreaterThan(100);
});

it('缓存复用相同目录，参数变化会重建索引，只保留最近访问的 16 个', () => {
  const original = tool('lookup', '', { course: { type: 'string' } });
  const modified = tool('lookup', '', { teacher: { type: 'string' } });
  const first = buildToolSearchIndex([original]);
  const second = buildToolSearchIndex([modified]);
  expect(second.search({ query: 'teacher' }).hits).toHaveLength(1);
  expect(first.search({ query: 'teacher' }).hits).toHaveLength(0);
  for (const entry of server('cache', 14)) buildToolSearchIndex([entry]);
  expect(buildToolSearchIndex([original])).toBe(first);
  buildToolSearchIndex([tool('extra')]);
  expect(buildToolSearchIndex([modified])).not.toBe(second);
  expect(buildToolSearchIndex([original])).toBe(first);
});

it('TS-08 按服务器名精确分页，默认每页 20 个', async () => {
  const github = server('github', 23);
  const find = search([...github, ...server('github_extra', 4)].reverse());
  const first = await find({ query: 'mcp__github' });
  expect(first).toMatchObject({ total: 23, returned: 20, next_offset: 20 });
  const last = await find({ query: 'mcp__github', offset: first.next_offset });
  expect(last).toMatchObject({ total: 23, returned: 3 });
  expect(last.next_offset).toBeUndefined();
  expect([...first.hits, ...last.hits].map(({ name }) => name)).toEqual(
    github.map((t) => t.definition.name),
  );
  expect((await find({ query: 'mcp__unknown' })).notice).toContain('github');
});

it('TS-09 单个超限 schema 推进游标，索引截断不影响返回的 schema', async () => {
  const schema = { key: { type: 'string', description: '查'.repeat(5_000) + 'end' } };
  const find = search([
    tool('mcp__github__a', '', { big: { description: '查'.repeat(11_000) } }),
    tool('mcp__github__b', '', schema),
    tool('mcp__github__c', '', schema),
    tool('mcp__github__d', '', schema),
  ]);
  const first = await find({ query: 'mcp__github' });
  expect(first).toMatchObject({ oversized: ['mcp__github__a'], returned: 0, next_offset: 1 });
  expect(first.notice).toContain('exact name');
  const second = await find({ query: 'mcp__github', offset: first.next_offset });
  expect(second).toMatchObject({ returned: 2, next_offset: 3 });
  expect(second.hits[0].input_schema.properties).toEqual(schema);
  expect((await find({ query: 'mcp__github', offset: second.next_offset })).returned).toBe(1);
});

it('精确搜索、选择和唯一命中都可逐字恢复超长参数声明，包括常量和默认值', async () => {
  const name = 'mcp__github__large';
  const description = '查'.repeat(40 * 1024);
  const large = tool(name, description, {
    mode: { type: 'string', enum: ['🚀'.repeat(12000), '中文'], description },
    description: { const: { description: 'must-keep' }, default: { description: 'default' } },
  });
  Object.assign(large.definition.parameters, { required: ['mode'] });
  const original = JSON.stringify(large.definition.parameters);
  const find = search([large]);
  for (const query of [name, 'select:' + name, 'mcp__github']) {
    let schema = '';
    let offset = 0;
    do {
      const page = await find({ query, schema_offset: offset });
      expect(page.returned).toBe(1);
      const hit = page.hits[0];
      expect(hit).toMatchObject({
        name,
        schema_offset: schema.length,
        schema_total_chars: original.length,
      });
      schema += hit.input_schema_json_slice;
      offset = hit.schema_next_offset;
    } while (offset);
    expect(schema).toBe(original);
  }
});

it('只有工具介绍超限时仍一次返回完整参数', async () => {
  const large = tool('lookup', 'x'.repeat(40000), { id: { type: 'integer' } });
  const page = await search([large])({ query: 'lookup' });
  expect(page.hits[0].input_schema).toEqual(large.definition.parameters);
});

it('精确选择区分已声明和缺失的工具，命名空间、正则和 schema 可组合搜索', async () => {
  const descriptor = {
    ...tool('upload', '', { recipients: { type: 'array', items: { enum: ['teacher'] } } }),
    namespace: 'canvas.assignments',
    requiredSkill: { name: 'submit' },
  };
  const find = search([descriptor, { ...tool('grade'), namespace: 'canvas.assignments.review' }]);
  expect(await find({ query: 'select:read,upload,missing' })).toMatchObject({
    already_available: ['read'],
    not_found: ['missing'],
    hits: [{ name: 'upload', skill_required: true, skill: 'submit' }],
  });
  expect(await find({ query: 'read' })).toMatchObject({ total: 0, already_available: ['read'] });
  expect((await find({ namespace: 'canvas' })).total).toBe(2);
  expect((await find({ namespace: 'canvas.assignments' })).total).toBe(1);
  expect(
    (await find({ namespace: 'canvas', regex: '^UPLOAD$', query: 'teacher' })).hits[0].name,
  ).toBe('upload');
  expect((await find({ regex: '[' })).error).toBeTruthy();
  expect((await find({ query: '  ' })).error).toBeTruthy();
});

it('TS-10 调用前只转换可无损往返的值，错误参数不能到达工具', async () => {
  const descriptor = tool('echo', '', {
    count: { type: 'integer', multipleOf: 2 },
    number: { type: 'number' },
    flag: { type: 'boolean' },
    list: { type: 'array', items: { type: 'string' } },
    id: { type: ['integer', 'string'] },
  });
  const execute = vi.spyOn(descriptor.definition, 'execute');
  const invoke = createMcpInvokeTool({ resolveDeferredTool: async () => ({ descriptor }) });
  const call = (params: object) =>
    invoke.execute(
      'id',
      { tool_name: 'echo', ...params },
      undefined,
      undefined,
      undefined as never,
    );
  const args = { count: '42', flag: 'true', list: '["a","b"]', id: '42' };
  expect((await call({ arguments: args })).isError).toBeFalsy();
  expect(execute.mock.calls[0]?.[1]).toEqual({ count: 42, flag: true, list: ['a', 'b'], id: '42' });
  expect(args.count).toBe('42');
  for (const bad of [
    { count: 3 },
    { count: '9007199254740993' },
    { count: Number.MAX_SAFE_INTEGER + 1 },
    { count: '01' },
    { count: '+2' },
    { flag: ' True ' },
    { number: '0.1234567890123456789' },
    { list: '[2]' },
    { list: '[{"__proto__":{}}]' },
  ]) {
    expect((await call({ arguments: bad })).isError).toBe(true);
  }
  for (const arguments_json of [
    '[]',
    '{"count":9007199254740993}',
    '{"nested":{"constructor":{}}}',
    '{"__proto__":1}',
  ]) {
    expect((await call({ arguments_json })).isError).toBe(true);
  }
  expect((await call({ arguments: {}, arguments_json: '{}' })).isError).toBe(true);
  expect(execute).toHaveBeenCalledTimes(1);
});

it('递归转换包装数组和对象，联合分支优先保留原值，歧义时拒绝转换', () => {
  const integer = { type: 'integer' };
  const schema = {
    type: 'object',
    properties: {
      list: { type: 'array', items: integer },
      nested: { type: 'object', properties: { key: { oneOf: [integer, { type: 'string' }] } } },
      mixed: { anyOf: [integer, { type: 'number' }] },
    },
  };
  expect(
    coerceToolArguments(schema, { list: { item: ['2.0', '1e3'] }, nested: '{"key":"42"}' }),
  ).toEqual({
    value: { list: [2, 1000], nested: { key: '42' } },
    coerced: true,
  });
  const raw = { nested: { key: '42' } };
  const unsafe = Number.MAX_SAFE_INTEGER + 1;
  expect(() => coerceToolArguments(schema, { list: [unsafe] })).toThrow('safe integer');
  expect(() => coerceToolArguments(schema, { mixed: unsafe })).toThrow('safe integer');
  expect(coerceToolArguments(schema, raw).value).toBe(raw);
  expect(() => coerceToolArguments(schema, { mixed: '3' })).toThrow();
  expect(coerceToolArguments(schema, { list: { item: '1' } }).value.list).toEqual([1]);
  expect(() => coerceToolArguments(schema, { list: '[' + ' '.repeat(256 * 1024) + ']' })).toThrow();
  let nested: unknown = 0;
  for (let i = 0; i < 129; i++) nested = [nested];
  expect(() => coerceToolArguments({}, { nested })).toThrow();
});

it('所有参数形状都拒绝失真的数值，允许字符串的联合类型保留原始编号', () => {
  const integer = { type: 'integer' };
  const number = { type: 'number' };
  const either = { anyOf: [{ type: 'string' }, integer] };
  for (const id of [
    integer,
    number,
    { anyOf: [integer, number] },
    { oneOf: [integer] },
    { allOf: [integer] },
    {},
    either,
  ]) {
    for (const value of [Number.MAX_SAFE_INTEGER + 1, -Infinity, NaN])
      expect(() => coerceToolArguments({ properties: { id } }, { id: value })).toThrow(
        'safe integer',
      );
  }
  const raw = { id: '9007199254740993' };
  expect(coerceToolArguments({ properties: { id: either } }, raw).value).toBe(raw);
  const requiredInteger = { properties: { id: { allOf: [integer] } } };
  expect(() => coerceToolArguments(requiredInteger, raw)).toThrow();
  expect(coerceToolArguments(requiredInteger, { id: '42' }).value).toEqual({ id: 42 });
});

it.each([{ id: 9007199254740992 }, { record: { id: '9007199254740993' } }])(
  'mcp_invoke 在转换前后拒绝不安全整数 %j',
  async (args) => {
    const descriptor = tool('lookup', '', {
      id: { type: 'string' },
      record: { type: 'object', patternProperties: { '^id$': { allOf: [{ type: 'integer' }] } } },
    });
    const execute = vi.spyOn(descriptor.definition, 'execute');
    const invoke = createMcpInvokeTool({ resolveDeferredTool: async () => ({ descriptor }) });
    const result = await invoke.execute(
      'call',
      { tool_name: 'lookup', arguments: args },
      undefined,
      undefined,
      undefined as never,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining('safe integer') });
    expect(execute).not.toHaveBeenCalled();
  },
);

it('mcp_invoke 经 Pi 调用，断开连接后拒绝旧名称', async () => {
  const descriptor = tool('echo');
  const resolveDeferredTool = vi
    .fn()
    .mockResolvedValueOnce({ descriptor })
    .mockResolvedValue({ unavailableReason: 'disconnected' });
  const observeTool = vi.fn();
  const invoke = createMcpInvokeTool({ resolveDeferredTool, observeTool });
  const executeTool = vi.fn(async () => ({
    toolCall: { id: 'id/1' },
    durationMs: 12,
    result: { content: [], details: undefined },
    isError: true,
  }));
  const call = () =>
    invoke.execute('id', { tool_name: 'echo' }, undefined, undefined, { executeTool } as never);
  expect((await call()).isError).toBe(true);
  expect(executeTool).toHaveBeenCalledWith('echo', {}, { signal: undefined, onUpdate: undefined });
  const unavailable = await call();
  expect(unavailable.details).toEqual({ code: 'TOOL_UNAVAILABLE' });
  expect(unavailable.content[0]).toMatchObject({
    text: expect.stringContaining('disconnected'),
  });
  expect(executeTool).toHaveBeenCalledTimes(1);
  expect(observeTool).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      toolName: 'echo',
      parentToolCallId: 'id',
      toolCallId: 'id/1',
      durationMs: 12,
      isError: true,
    }),
  );
});

it('工具定义改变后直接执行时只在日志里区分网关和子调用编号', async () => {
  const descriptor = { ...tool('echo'), inlineSchemaChanged: true };
  const execute = vi.spyOn(descriptor.definition, 'execute');
  const observeTool = vi.fn();
  for (const observe of [undefined, observeTool]) {
    const invoke = createMcpInvokeTool({
      resolveDeferredTool: async () => ({ descriptor }),
      observeTool: observe,
    });
    await invoke.execute(
      'gateway',
      { tool_name: 'echo' },
      undefined,
      undefined,
      undefined as never,
    );
  }
  expect(execute).toHaveBeenCalledTimes(2);
  expect(execute.mock.calls[1]).toEqual(execute.mock.calls[0]);
  expect(observeTool).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      parentToolCallId: 'gateway',
      toolCallId: 'gateway/live',
      isError: false,
    }),
  );
});
