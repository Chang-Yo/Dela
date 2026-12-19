import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import Database from 'better-sqlite3';
import { expect, it, onTestFinished, vi } from 'vitest';
import { coreSchema } from '../../data/schema';
import { provideTestHostPorts } from '../../test/host-mock';
import type { SkillCatalogItem } from '../contracts';
import { buildSkillCatalog, computeSkillDescriptionBudget } from '../skill-catalog/catalog';
import {
  createSkillTool,
  guardSkillManagedTool,
  resolveSafeSkillPath,
  SessionSkillReceipts,
} from '../skill-catalog/skill-tool';
import {
  computeDecayedSkillScore,
  isFreshSkill,
  readSkillUsageMap,
  recordSkillUsed,
  syncSeenSkills,
} from '../skill-catalog/usage-store';
import { estimateTextTokens, normalizeSkillKey } from '../token-estimate';

function skill(name: string, overrides: Partial<SkillCatalogItem> = {}): SkillCatalogItem {
  return {
    name,
    key: normalizeSkillKey(name),
    origin: 'user',
    description: 'ok',
    filePath: `/skills/${name}/SKILL.md`,
    baseDir: `/skills/${name}`,
    ...overrides,
  };
}

function call(tool: ToolDefinition, args: Record<string, unknown>, signal?: AbortSignal) {
  return tool.execute('test', args, signal, undefined, undefined as never);
}

it.each([
  [10_000, 200],
  [1_000_000, 5000],
])('SK-01 窗口 %i 的描述预算为 %i，名称和提示不占预算', (window, budget) => {
  const skills = Array.from({ length: 100 }, (_, i) =>
    skill(`task-${String(i).padStart(2, '0')}`, { description: '中文📚'.repeat(30) }),
  );
  const plan = buildSkillCatalog(skills.toReversed(), window);
  const namesOnly = plan.rendered.replace(/^(- [^:\n]+): .*$/gm, '$1');
  expect(namesOnly.split('\n').filter((line) => line.startsWith('- '))).toEqual(
    skills.map(({ name }) => `- ${name}`),
  );
  expect(plan.rendered).toContain('Skills listed without a description');
  expect(plan.budgetTokens).toBe(budget);
  expect(plan.descriptionTokens).toBe(
    estimateTextTokens(plan.rendered) - estimateTextTokens(namesOnly),
  );
  expect(plan.descriptionTokens).toBeGreaterThan(0);
  expect(plan.descriptionTokens).toBeLessThanOrEqual(budget);
  expect(plan.signatures.size).toBe(100);
});

it('SK-01 只对启用项去重，受保护描述优先保留，超长描述按完整码点截断', () => {
  const disabled = skill('mail', { disableModelInvocation: true });
  const long = '📁'.repeat(1025);
  const items = [
    disabled,
    skill('Mail', { description: '  first\n  value   ' }),
    skill('ＭＡＩＬ'),
    skill('docs', { description: long }),
    skill('z', { description: long, protected: true }),
  ];
  const plan = buildSkillCatalog(items, 50);
  expect(plan.rendered.split('\n').slice(-4)).toEqual([
    `- z: ${long}`,
    '- docs',
    '- Mail',
    '</available_skills>',
  ]);
  expect(plan.includedDescriptions).toEqual(new Set(['z']));
  expect(plan.signatures.get('mail')).toBe('first value');
  expect(plan.signatures.get('docs')).toBe('📁'.repeat(1023) + '…');
  expect(plan.descriptionTokens).toBe(0);
  expect(buildSkillCatalog([disabled], 0)).toEqual({
    budgetTokens: 5000,
    descriptionTokens: 0,
    rendered: '',
    includedDescriptions: new Set(),
    signatures: new Map(),
  });
  expect(computeSkillDescriptionBudget(Number.NaN)).toBe(5000);
});

it('SK-01 受保护项先占预算，跳过放不下的描述，按优先级补入短描述', () => {
  const items = [
    skill('a', { origin: 'builtin', description: 'too long' }),
    skill('b'),
    skill('c', { origin: 'builtin' }),
    skill('z', { protected: true }),
  ];
  const plan = buildSkillCatalog(items, 100);
  expect(plan.includedDescriptions).toEqual(new Set(['z', 'c']));
  expect(plan.descriptionTokens).toBe(1);
  expect(buildSkillCatalog(items, 1000).rendered).not.toContain(
    'Skills listed without a description',
  );
});

it('SK-02 使用权重每 30 天减半，同分时七天内首次发现的未用技能优先', () => {
  const day = 86_400_000;
  const now = 100 * day;
  const used = { skillKey: 'old', useCount: 10, lastUsedAtMs: now - 30 * day, firstSeenAtMs: day };
  expect(computeDecayedSkillScore(used, now)).toBe(5);
  expect(computeDecayedSkillScore(used, now + 30 * day)).toBe(2.5);
  expect(computeDecayedSkillScore(used, day)).toBe(10);
  expect(computeDecayedSkillScore({ ...used, lastUsedAtMs: 0 }, now)).toBe(10);
  const fresh = { skillKey: 'new', useCount: 0, lastUsedAtMs: 0, firstSeenAtMs: now - 7 * day };
  expect(isFreshSkill(fresh, now)).toBe(true);
  expect(isFreshSkill(fresh, now + 1)).toBe(false);
  const stats = new Map([
    ['new', fresh],
    ['old', { ...fresh, skillKey: 'old', firstSeenAtMs: day }],
  ]);
  const items = [skill('old', { origin: 'builtin' }), skill('new')];
  expect(buildSkillCatalog(items, 50, stats, now).includedDescriptions).toEqual(new Set(['new']));
  stats.set('old', used);
  expect(buildSkillCatalog(items, 50, stats, now).includedDescriptions).toEqual(new Set(['old']));
});

it('SK-02 SQLite 按统一键首次登记并累加使用次数，重复发现不覆盖统计', () => {
  const db = new Database(':memory:');
  provideTestHostPorts({ database: () => db });
  onTestFinished(() => {
    provideTestHostPorts({});
    db.close();
  });
  syncSeenSkills(['mail'], 10);
  recordSkillUsed('mail', 20);
  expect(readSkillUsageMap().size).toBe(0);
  for (const sql of coreSchema.tables) db.exec(sql);
  syncSeenSkills(['Mail', 'calendar'], 100);
  recordSkillUsed('/ＭＡＩＬ', 200);
  recordSkillUsed('mail', 300);
  syncSeenSkills(['mail'], 400);
  recordSkillUsed('docs', 500);
  expect(readSkillUsageMap([' /MAIL '])).toEqual(
    new Map([['mail', { skillKey: 'mail', useCount: 2, firstSeenAtMs: 100, lastUsedAtMs: 300 }]]),
  );
  const all = readSkillUsageMap();
  expect(all.get('calendar')).toMatchObject({ useCount: 0, lastUsedAtMs: 0, firstSeenAtMs: 100 });
  expect(all.get('docs')).toMatchObject({ useCount: 1, firstSeenAtMs: 500, lastUsedAtMs: 500 });
  expect(readSkillUsageMap([]).size).toBe(0);
  const plan = buildSkillCatalog([skill('calendar'), skill('mail')], 50, undefined, 600);
  expect(plan.includedDescriptions).toEqual(new Set(['mail']));
});

it('SK-03 同名项目技能不能解锁内置工具，成功加载内置技能后才转发执行', async () => {
  const receipts = new SessionSkillReceipts();
  const execute = vi.fn(async () => ({ content: [], details: { executed: true } }));
  const requirement = { name: 'mail', origin: 'builtin' } as const;
  const domain = guardSkillManagedTool(
    {
      name: 'mail_list',
      label: 'mail_list',
      description: 'List mail',
      parameters: { type: 'object' } as ToolDefinition['parameters'],
      execute,
    },
    requirement,
    receipts,
  );
  let live = skill('mail', { origin: 'project' });
  const onRecordUsage = vi.fn();
  const load = createSkillTool({
    receipts,
    onRecordUsage,
    getLiveSkills: () => [live],
    readSkillContent: async () => 'Workflow',
    getManagedToolsForSkill: () => [{ ...domain, requiredSkill: requirement }],
    isPtcActive: () => true,
  });
  expect(load).toMatchObject({ name: 'skill', exposure: 'model-only', executionMode: 'parallel' });
  const blocked = { isError: true, details: { code: 'SKILL_REQUIRED', requiredSkill: 'mail' } };
  expect(await call(domain, {})).toMatchObject(blocked);
  const project = await call(load, { name: 'mail' });
  expect(project.details).not.toHaveProperty('unlockedTools');
  expect(receipts.hasLoaded('mail', 'project')).toBe(true);
  expect(await call(domain, {})).toMatchObject(blocked);
  expect(execute).not.toHaveBeenCalled();

  live = skill('mail', { origin: 'builtin' });
  const loaded = await call(load, { name: ' /ＭＡＩＬ ' });
  expect(loaded.details).toMatchObject({
    found: true,
    readable: true,
    origin: 'builtin',
    unlockedTools: ['mail_list'],
  });
  expect(loaded.content[0]).toMatchObject({
    text: expect.stringContaining('## Tools unlocked by this Skill'),
  });
  expect(loaded.content[0]).toMatchObject({ text: expect.stringContaining('`run_code`') });
  expect(onRecordUsage).toHaveBeenLastCalledWith('mail');
  expect((await call(domain, {})).details).toEqual({ executed: true });
  expect(execute).toHaveBeenCalledOnce();

  const message = { role: 'toolResult', toolName: 'skill', ...loaded };
  receipts.restoreFromBranchMessages(
    [message, { role: 'compactionSummary' }, { ...message, isError: true }],
    () => live,
  );
  expect(receipts.hasLoaded('mail')).toBe(false);
  receipts.restoreFromBranchMessages([message], () => ({ ...live, origin: 'project' }));
  expect(receipts.hasLoaded('mail')).toBe(false);
  receipts.restoreFromBranchMessages([message], () => ({ ...live, disableModelInvocation: true }));
  expect(receipts.hasLoaded('mail')).toBe(false);
  receipts.restoreFromBranchMessages([message], () => live);
  expect(receipts.hasLoaded('/Mail', 'builtin')).toBe(true);
  receipts.clear();
  expect(await call(domain, {})).toMatchObject(blocked);
});

it('SK-03 未指定来源的工具只随内置技能展示，关闭 PTC 时提供 mcp_invoke 参数', async () => {
  let live = skill('mail', { origin: 'project' });
  const tool = createSkillTool({
    receipts: new SessionSkillReceipts(),
    getLiveSkills: () => [live],
    readSkillContent: async () => 'Workflow',
    getManagedToolsForSkill: () => [
      { name: 'mail_list', description: 'List mail', parameters: { type: 'object' } },
    ],
  });
  expect((await call(tool, { name: 'mail' })).details).not.toHaveProperty('unlockedTools');
  live = skill('mail', { origin: 'builtin' });
  const result = await call(tool, { name: 'mail' });
  const [block] = result.content;
  if (block?.type !== 'text') throw new Error('Expected skill instructions');
  expect(block.text).toContain('`mcp_invoke`');
  expect(JSON.parse(block.text.split('\n').at(-1)!)).toEqual([
    { name: 'mail_list', description: 'List mail', input_schema: { type: 'object' } },
  ]);
});

it('SK-04 已禁用、未找到和空名称均不读取文件，只有禁用标为 unavailable', async () => {
  const readSkillContent = vi.fn();
  const tool = createSkillTool({
    receipts: new SessionSkillReceipts(),
    readSkillContent,
    getLiveSkills: () => [skill('flagged', { disableModelInvocation: true })],
    isSkillDisabled: (key) => key === 'mail',
  });
  for (const [name, unavailable] of [
    [' /Mail ', true],
    ['flagged', true],
    ['missing', false],
    ['/', false],
  ] as const) {
    expect(await call(tool, { name })).toMatchObject({
      isError: true,
      details: { kind: 'skill', skill: name.trim(), found: false, readable: false, unavailable },
    });
  }
  expect(readSkillContent).not.toHaveBeenCalled();
});

it('SK-05 拒绝越界、目录和指向目录外文件的 SKILL.md 链接，读取失败不授权', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dela-skill-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const baseDir = join(root, 'mail');
  const filePath = join(baseDir, 'SKILL.md');
  await mkdir(baseDir);
  await writeFile(join(baseDir, 'inside.md'), 'allowed');
  await writeFile(join(root, 'outside.md'), 'private');
  expect(await resolveSafeSkillPath(baseDir, 'inside.md')).toBe(
    await realpath(join(baseDir, 'inside.md')),
  );
  expect(await resolveSafeSkillPath(baseDir, '../outside.md')).toBeNull();
  expect(await resolveSafeSkillPath(baseDir, baseDir)).toBeNull();
  await symlink(join(root, 'outside.md'), filePath, 'file');
  expect(await resolveSafeSkillPath(baseDir, filePath)).toBeNull();
  const receipts = new SessionSkillReceipts();
  const onRecordUsage = vi.fn();
  const tool = createSkillTool({
    receipts,
    onRecordUsage,
    getLiveSkills: () => [skill('mail', { baseDir, filePath })],
  });
  expect(await call(tool, { name: 'mail' })).toMatchObject({
    isError: true,
    details: { found: true, readable: false },
  });
  expect(receipts.hasLoaded('mail')).toBe(false);
  expect(onRecordUsage).not.toHaveBeenCalled();
});

it('远端技能通过回调读取，读取前后取消都不登记使用或授权', async () => {
  const remote = skill('remote', { origin: 'remote' });
  const controller = new AbortController();
  const receipts = new SessionSkillReceipts();
  const onRecordUsage = vi.fn();
  const readSkillContent = vi.fn(async () => 'Remote instructions');
  const tool = createSkillTool({
    receipts,
    onRecordUsage,
    getLiveSkills: () => [remote],
    readSkillContent,
  });
  const loaded = await call(tool, { name: 'remote' }, controller.signal);
  expect(loaded.content[0]).toEqual({
    type: 'text',
    text: `# Skill: remote\nLocation: ${remote.filePath}\nBase directory: ${remote.baseDir}\n\nRemote instructions`,
  });
  expect(readSkillContent).toHaveBeenCalledWith(remote, controller.signal);
  receipts.clear();
  readSkillContent.mockImplementationOnce(async () => {
    controller.abort();
    return 'Cancelled';
  });
  await expect(call(tool, { name: 'remote' }, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  await expect(call(tool, { name: 'remote' }, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(receipts.hasLoaded('remote')).toBe(false);
  expect(readSkillContent).toHaveBeenCalledTimes(2);
  expect(onRecordUsage).toHaveBeenCalledOnce();
});
