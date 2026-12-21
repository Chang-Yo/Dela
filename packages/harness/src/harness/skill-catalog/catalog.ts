import type { SkillCatalogItem, SkillCatalogPlan, SkillUsageStats } from '../contracts';
import { collapseSingleLine, estimateTextTokens, normalizeSkillKey } from '../token-estimate';
import {
  computeDecayedSkillScore,
  isFreshSkill,
  readSkillUsageMap,
  syncSeenSkills,
} from './usage-store';

export function computeSkillDescriptionBudget(contextWindow: number): number {
  return contextWindow > 0 && Number.isFinite(contextWindow)
    ? Math.min(Math.floor(0.02 * contextWindow), 5000)
    : 5000;
}

export function buildSkillCatalog(
  items: readonly SkillCatalogItem[],
  contextWindow: number,
  usage?: ReadonlyMap<string, SkillUsageStats>,
  nowMs = Date.now(),
): SkillCatalogPlan {
  const budgetTokens = computeSkillDescriptionBudget(contextWindow);
  const signatures = new Map<string, string>();
  const skills: SkillCatalogItem[] = [];
  for (const item of items) {
    if (item.disableModelInvocation) continue;
    const key = normalizeSkillKey(item.name);
    if (!key || signatures.has(key)) continue;
    const line = item.description.replace(/\s+/gu, ' ').trim();
    const description = item.protected ? line : collapseSingleLine(line, 1024);
    signatures.set(key, description);
    skills.push({ ...item, key, description });
  }
  if (!skills.length) {
    return {
      rendered: '',
      includedDescriptions: new Set(),
      signatures,
      descriptionTokens: 0,
      budgetTokens,
    };
  }

  if (!usage) {
    const keys = [...signatures.keys()];
    syncSeenSkills(keys, nowMs);
    usage = readSkillUsageMap(keys);
  }
  skills.sort(
    (a, b) => Number(!!b.protected) - Number(!!a.protected) || a.name.localeCompare(b.name),
  );
  const protectedKeys = new Set(skills.filter((item) => item.protected).map((item) => item.key));
  const candidates = skills
    .filter((item) => !item.protected && item.description)
    .map((item) => {
      const stats = usage.get(item.key);
      return {
        item,
        score: computeDecayedSkillScore(stats, nowMs),
        fresh: isFreshSkill(stats, nowMs),
      };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.fresh) - Number(a.fresh) ||
        Number(b.item.origin === 'builtin') - Number(a.item.origin === 'builtin') ||
        a.item.name.localeCompare(b.item.name),
    );

  const selected = new Set(protectedKeys);
  function renderCatalog(described: ReadonlySet<string>): string {
    const lines = [
      '<available_skills>',
      'Load a skill with the `skill` tool (pass its exact name) before starting a task that matches it.',
    ];
    // 两次测量共用同一段提示，避免把仅列名称的说明算进描述预算。
    if (skills.some((item) => !selected.has(item.key) || !item.description)) {
      lines.push(
        'Skills listed without a description are also available; call `skill` with the name to read full instructions.',
      );
    }
    for (const { key, name, description } of skills) {
      lines.push(described.has(key) && description ? `- ${name}: ${description}` : `- ${name}`);
    }
    lines.push('</available_skills>');
    return lines.join('\n');
  }

  const namesOnly = new Set<string>();
  const cost = (keys: ReadonlySet<string>) => estimateTextTokens(renderCatalog(keys));
  let remaining = budgetTokens - (cost(protectedKeys) - cost(namesOnly));
  const addedOrder: string[] = [];
  for (const { item } of candidates) {
    const increment = estimateTextTokens(`: ${item.description}`);
    if (increment > remaining) continue;
    selected.add(item.key);
    addedOrder.push(item.key);
    remaining -= increment;
  }

  while (addedOrder.length && cost(selected) - cost(namesOnly) > budgetTokens) {
    selected.delete(addedOrder.pop()!);
  }
  const rendered = renderCatalog(selected);
  return {
    rendered,
    includedDescriptions: selected,
    signatures,
    descriptionTokens: estimateTextTokens(rendered) - cost(protectedKeys),
    budgetTokens,
  };
}
