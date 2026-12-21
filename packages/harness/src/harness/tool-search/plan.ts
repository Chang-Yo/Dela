import type { HarnessModelContext, HarnessToolDescriptor, HarnessToolLoading } from '../contracts';
import { estimateSchemaTokens } from '../token-estimate';
import { buildToolSearchIndex } from './search-index';

export const MAX_INLINE_CANDIDATE_COUNT = 64;
export const DIRECT_DEFER_BUDGET_TOKENS = 27_500;
export const WINDOW_THRESHOLD_PCT = 0.15;

type Entry = HarnessToolDescriptor & { loading?: HarnessToolLoading | 'inline' };

export function planToolSearch(
  entries: readonly Entry[],
  model: HarnessModelContext,
  options: {
    ptcActive: boolean;
    enabled?: boolean;
    deferBudgetTokens?: number;
    thresholdPct?: number;
    maxInlineCount?: number;
  },
) {
  const forced = new Set<Entry>();
  const candidates = new Set<Entry>();
  let estimatedTokens = 0;
  for (const entry of entries) {
    const { exposure } = entry.definition;
    if (entry.requiredSkill || entry.loading === 'on_demand' || exposure === 'deferred') {
      forced.add(entry);
    } else if (
      entry.source === 'mcp' &&
      entry.loading !== 'inline' &&
      exposure !== 'direct' &&
      exposure !== 'model-only'
    ) {
      candidates.add(entry);
      estimatedTokens += estimateSchemaTokens(entry.definition);
    }
  }
  const windowBudget = Math.floor(
    (options.thresholdPct ?? WINDOW_THRESHOLD_PCT) * model.contextWindow,
  );
  const budgetTokens = options.ptcActive
    ? windowBudget
    : Math.min(options.deferBudgetTokens ?? DIRECT_DEFER_BUDGET_TOKENS, windowBudget);
  const autoDefer =
    options.enabled !== false &&
    (candidates.size > (options.maxInlineCount ?? MAX_INLINE_CANDIDATE_COUNT) ||
      (budgetTokens > 0 && estimatedTokens > budgetTokens));
  const inlineTools: HarnessToolDescriptor[] = [];
  const deferredTools: HarnessToolDescriptor[] = [];
  for (const entry of entries) {
    if (forced.has(entry) || (autoDefer && candidates.has(entry))) deferredTools.push(entry);
    else inlineTools.push(entry);
  }

  return {
    deferred: deferredTools.length > 0,
    autoDecision: autoDefer ? ('deferred' as const) : ('inline' as const),
    inlineTools,
    deferredTools,
    deferredByName: new Map(deferredTools.map((tool) => [tool.definition.name, tool])),
    index: buildToolSearchIndex(deferredTools, options),
    stats: {
      candidateCount: candidates.size,
      deferredCount: deferredTools.length,
      estimatedTokens,
      budgetTokens,
    },
  };
}
