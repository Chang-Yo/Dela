import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { SkillCatalogItem } from '../contracts';
import {
  diffSignatures,
  formatToolAvailabilityNotice,
  sameDeviations,
  shouldEmitDeviationNotice,
} from '../prefix-freeze/notices';
import {
  injectWindowMessages,
  type PrefixWindowInput,
  PrefixWindowManager,
} from '../prefix-freeze/window';
import { buildSkillCatalog } from '../skill-catalog/catalog';
import { createSkillTool, SessionSkillReceipts } from '../skill-catalog/skill-tool';

function inline(name: string, version = 'v1') {
  return {
    name,
    label: name,
    description: `${name} ${version}`,
    parameters: {
      type: 'object',
      properties: { [version]: { type: 'string' } },
    } as ToolDefinition['parameters'],
    signature: version,
    execute: vi.fn(async () => ({ content: [], details: { version } })),
  };
}

function live(overrides: Partial<PrefixWindowInput> = {}): PrefixWindowInput {
  return {
    fingerprint: { provider: 'test', modelId: 'first', contextWindow: 128_000, ptcActive: false },
    inlineTools: [inline('tool_search'), inline('mcp_invoke'), inline('read')],
    deferredTools: new Map([['lookup', { signature: 'v1', serverName: 'docs' }]]),
    deferredCatalogMessage:
      '<system-reminder>\n<deferred-tool-catalog>lookup</deferred-tool-catalog>\n</system-reminder>',
    skillCatalog: '<available_skills>\n- mail: List mail\n</available_skills>',
    skillSignatures: new Map([['mail', 'List mail']]),
    agentsFiles: [{ path: 'AGENTS.md', content: 'Instructions' }],
    ...overrides,
  };
}

function answered(manager: PrefixWindowManager, input = live()) {
  const plan = manager.planTurn(input);
  manager.confirmResponse(plan.planId, { stopReason: 'stop', contentLength: 1 });
  return plan;
}

it('CACHE-01 首轮报错或空取消不冻结，过期确认不生效，有正文的取消会冻结', () => {
  const manager = new PrefixWindowManager();
  const failed = manager.planTurn(live());
  manager.confirmResponse(failed.planId, { stopReason: 'error', contentLength: 10 });
  const retry = manager.planTurn(live({ skillCatalog: 'retry' }));
  expect(retry.skillCatalog).toBe('retry');
  manager.confirmResponse(retry.planId, { stopReason: 'aborted', contentLength: 0 });
  const outdated = manager.planTurn(live({ skillCatalog: 'outdated' }));
  const accepted = manager.planTurn(live({ skillCatalog: 'accepted' }));
  manager.confirmResponse(outdated.planId, { contentLength: 1 });
  manager.confirmResponse(accepted.planId, { stopReason: 'aborted', contentLength: 1 });
  expect(manager.planTurn(live()).skillCatalog).toBe('accepted');
});

it('CACHE-02 新增工具只改变末条用户消息，保留最初声明、目录和项目指令的字节', () => {
  const manager = new PrefixWindowManager();
  const first = answered(manager);
  const added = live({
    inlineTools: [...live().inlineTools, inline('connected')],
    deferredTools: new Map([...live().deferredTools, ['find_docs', { signature: 'v1' }]]),
    deferredCatalogMessage: 'new tools',
    skillCatalog: 'new ranking',
    agentsFiles: [{ path: 'AGENTS.md', content: 'Updated' }],
  });
  const next = answered(manager, added);
  expect(JSON.stringify(next.inlineTools)).toBe(JSON.stringify(first.inlineTools));
  expect(next.deferredCatalogMessage).toBe(first.deferredCatalogMessage);
  expect(next.skillCatalog).toBe(first.skillCatalog);
  expect(next.agentsFiles).toEqual(first.agentsFiles);
  expect(next.trailingNotices).toHaveLength(1);
  const [notice] = next.trailingNotices;
  expect(notice).toContain('<tool-availability-update>');
  expect(notice).toContain('connected');
  expect(notice).toContain('find_docs');
  expect(notice).toContain('mcp_invoke');
  const history: AgentMessage[] = [
    { role: 'compactionSummary', summary: 'first', tokensBefore: 1200, timestamp: 1 },
    { role: 'user', content: 'old', timestamp: 2 },
    { role: 'compactionSummary', summary: 'latest', tokensBefore: 1500, timestamp: 3 },
    { role: 'user', content: 'current', timestamp: 10 },
    {
      role: 'toolResult',
      toolName: 'read',
      toolCallId: 'call',
      content: [],
      isError: false,
      timestamp: 11,
    },
  ];
  const messages = injectWindowMessages(history, next);
  expect(messages).toEqual([
    ...history.slice(0, 3),
    expect.objectContaining({ role: 'user', content: first.deferredCatalogMessage }),
    { role: 'user', content: `current\n\n${notice}`, timestamp: 10 },
    history[4],
  ]);
  expect(history).toHaveLength(5);
  expect(history[3]).toMatchObject({ content: 'current' });

  const more = answered(manager, {
    ...added,
    deferredTools: new Map([['find_docs', { signature: 'v2' }]]),
  });
  expect(more.trailingNotices[0]).toContain('connected');
  expect(more.trailingNotices[0]).toContain('find_docs');
  expect(more.trailingNotices[0]).toContain('lookup');
});

it('CACHE-02 多段内容保留图片，通知合成末尾文本块，没有摘要时目录放在开头', () => {
  const blocks = [
    { type: 'image', data: 'pic' },
    { type: 'text', text: 'task' },
  ];
  const history = [{ role: 'user', content: blocks }];
  const messages = injectWindowMessages(history, {
    deferredCatalogMessage: 'catalog',
    trailingNotices: ['tools', 'skills'],
  });
  expect(messages[0]).toMatchObject({ role: 'user', content: 'catalog' });
  expect(messages[1]?.content).toEqual([...blocks, { type: 'text', text: 'tools\n\nskills' }]);
  expect(history[0]?.content).toHaveLength(2);
});

it('CACHE-03 停用或变更参数的内联工具保留原始声明且拒绝执行', async () => {
  const manager = new PrefixWindowManager();
  const tool = inline('docs_search');
  const first = answered(manager, live({ inlineTools: [tool] }));
  const schema = JSON.stringify(first.inlineTools);
  tool.description = 'mutated';
  Object.assign(tool.parameters, { additionalProperties: false });
  Object.assign(first.inlineTools[0]!.parameters, { required: ['v1'] });
  const disabled = answered(manager, live({ inlineTools: [{ ...tool, exposure: 'hidden' }] }));
  expect(JSON.stringify(disabled.inlineTools)).toBe(schema);
  expect(
    await disabled.inlineTools[0]!.execute('id', {}, undefined, undefined, undefined as never),
  ).toMatchObject({
    isError: true,
    details: { unavailable: true, toolName: 'docs_search' },
  });
  expect(tool.execute).not.toHaveBeenCalled();

  const updated = inline('docs_search', 'v2');
  const changed = answered(manager, live({ inlineTools: [updated] }));
  expect(JSON.stringify(changed.inlineTools)).toBe(schema);
  expect(changed.trailingNotices[0]).toContain('re-run `tool_search`');
  expect(
    await changed.inlineTools[0]!.execute('id', {}, undefined, undefined, undefined as never),
  ).toMatchObject({
    isError: true,
    content: [{ text: expect.stringContaining('tool_search') }],
  });
  expect(updated.execute).not.toHaveBeenCalled();
});

it('CACHE-04 失败的通知重发，工具和技能分别恢复时各提醒一次', () => {
  const manager = new PrefixWindowManager();
  answered(manager);
  const update = live({
    deferredTools: new Map(),
    skillSignatures: new Map([
      ['calendar', 'Show\n events'],
      ['mail', 'Read inbox'],
    ]),
  });
  const failed = manager.planTurn(update);
  expect(failed.trailingNotices).toHaveLength(2);
  manager.confirmResponse(failed.planId, { stopReason: 'error', contentLength: 0 });
  const retry = answered(manager, update);
  expect(retry.trailingNotices).toEqual(failed.trailingNotices);
  expect(retry.trailingNotices[1]).toContain('calendar: Show events');
  expect(retry.trailingNotices[1]).toContain('mail: Read inbox');
  expect(answered(manager, update).trailingNotices).toEqual([]);

  const skillsOnly = live({ skillSignatures: update.skillSignatures });
  const toolsReverted = answered(manager, skillsOnly);
  expect(toolsReverted.trailingNotices).toHaveLength(1);
  expect(toolsReverted.trailingNotices[0]).toContain('<tool-availability-update>');
  expect(toolsReverted.trailingNotices[0]).toContain('reverted');
  expect(answered(manager, skillsOnly).trailingNotices).toEqual([]);
  const skillsReverted = answered(manager);
  expect(skillsReverted.trailingNotices).toHaveLength(1);
  expect(skillsReverted.trailingNotices[0]).toContain('<skill-availability-update>');
  expect(skillsReverted.trailingNotices[0]).toContain('reverted');
  expect(answered(manager).trailingNotices).toEqual([]);
});

it('CACHE-04 差异与顺序无关，仅当服务器没有剩余工具时才合并移除提示', () => {
  const entry = { signature: 'v1', serverName: 'docs' };
  const frozen = new Map(['a1', 'a2', 'a3', 'a4'].map((name) => [name, entry]));
  const liveTools = new Map([['a4', entry]]);
  const partial = diffSignatures(frozen, liveTools);
  expect(sameDeviations(new Map([...partial].reverse()), partial)).toBe(true);
  expect(shouldEmitDeviationNotice(undefined, true, new Map())).toBe(true);
  expect(formatToolAvailabilityNotice(partial, { liveTools })).toContain('a1, a2, a3');
  const removed = diffSignatures(frozen, new Map());
  expect(formatToolAvailabilityNotice(removed)).toContain('all 4 tools from server "docs"');
});

it('CACHE-05 切换模型、PTC、上游提示或压缩上下文后重新建立窗口', () => {
  const manager = new PrefixWindowManager();
  answered(manager);
  let fingerprint = live().fingerprint;
  for (const change of [
    { modelId: 'second' },
    { ptcActive: true },
    { upstreamPromptHash: 'updated' },
  ]) {
    fingerprint = { ...fingerprint, ...change };
    const skillCatalog = JSON.stringify(change);
    const plan = answered(manager, live({ fingerprint, skillCatalog }));
    expect(plan.skillCatalog).toBe(skillCatalog);
    expect(plan.trailingNotices).toEqual([]);
  }
  const pending = manager.planTurn(live({ fingerprint, skillSignatures: new Map() }));
  expect(pending.trailingNotices[0]).toContain('unavailable via the skill tool');
  manager.resetWindow('compaction');
  manager.confirmResponse(pending.planId, { contentLength: 1 });
  const after = answered(manager, live({ fingerprint, skillCatalog: 'fresh' }));
  expect(after.skillCatalog).toBe('fresh');
  expect(answered(manager, live({ fingerprint })).trailingNotices).toEqual([]);
});

it('CACHE-05 首次需要延迟工具的入口时刷新声明', () => {
  const manager = new PrefixWindowManager();
  answered(
    manager,
    live({ inlineTools: [inline('read')], deferredTools: new Map(), deferredCatalogMessage: '' }),
  );
  const next = answered(manager);
  expect(next.inlineTools.map(({ name }) => name)).toContain('tool_search');
  expect(next.deferredCatalogMessage).toBe(live().deferredCatalogMessage);
  expect(next.trailingNotices).toEqual([]);
});

it('CACHE-06 只改正文不会改变目录或发通知，再加载技能会读取新正文', async () => {
  const baseDir = await mkdtemp(join(tmpdir(), 'dela-skill-body-'));
  onTestFinished(() => rm(baseDir, { recursive: true, force: true }));
  const filePath = join(baseDir, 'SKILL.md');
  const item: SkillCatalogItem = {
    baseDir,
    filePath,
    key: 'mail',
    name: 'mail',
    description: 'Read inbox',
    origin: 'project',
  };
  const header = '---\nname: mail\ndescription: Read inbox\n---\n';
  const load = createSkillTool({
    getLiveSkills: () => [item],
    receipts: new SessionSkillReceipts(),
  });
  const read = () => load.execute('id', { name: 'mail' }, undefined, undefined, undefined as never);
  const manager = new PrefixWindowManager();
  const turn = () => {
    const catalog = buildSkillCatalog([item], 128_000);
    return answered(
      manager,
      live({ skillCatalog: catalog.rendered, skillSignatures: catalog.signatures }),
    );
  };
  await writeFile(filePath, header + 'Original instructions');
  const first = turn();
  expect((await read()).content[0]).toMatchObject({
    text: expect.stringContaining('Original instructions'),
  });
  await writeFile(filePath, header + 'New instructions');
  const next = turn();
  expect(next.skillCatalog).toBe(first.skillCatalog);
  expect(next.trailingNotices).toEqual([]);
  expect((await read()).content[0]).toMatchObject({
    text: expect.stringContaining('New instructions'),
  });
});
