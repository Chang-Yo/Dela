import type { ExtensionRunner, ToolDefinition } from '@earendil-works/pi-coding-agent';

export interface HarnessModelContext {
  provider: string;
  modelId: string;
  contextWindow: number;
  maxOutputTokens: number;
}

export type HarnessToolSource = 'builtin' | 'domain' | 'mcp';
export type HarnessToolLoading = 'default' | 'on_demand';

export interface HarnessToolDescriptor {
  definition: ToolDefinition;
  source: HarnessToolSource;
  serverName?: string;
  namespace?: string;
  requiredSkill?: { name: string; origin?: SkillCatalogItem['origin'] };
  sequential?: boolean;
  inlineSchemaChanged?: boolean;
  emitToolCall?: ExtensionRunner['emitToolCall'];
}

export interface SkillCatalogItem {
  name: string;
  key: string;
  description: string;
  origin: 'builtin' | 'app' | 'user' | 'project' | 'remote';
  filePath: string;
  baseDir: string;
  disableModelInvocation?: boolean;
  protected?: boolean;
  ownerSignal?: AbortSignal;
}

export interface SkillUsageStats {
  skillKey: string;
  useCount: number;
  lastUsedAtMs: number;
  firstSeenAtMs: number;
}

export interface SkillCatalogPlan {
  rendered: string;
  includedDescriptions: ReadonlySet<string>;
  signatures: ReadonlyMap<string, string>;
  descriptionTokens: number;
  budgetTokens: number;
}

export interface AvailabilityDeviation {
  status: 'added' | 'changed' | 'removed';
  signature?: string;
  serverName?: string;
  detail?: string;
}

export interface PtcTruncationInfo {
  truncated: boolean;
  hasMore?: boolean;
  nextOffset?: number;
  fullOutputPath?: string;
}

export interface PtcToolError {
  code: string;
  message: string;
  retryable?: boolean;
  toolCallId: string;
}

export interface PtcToolResult<T = unknown> {
  status: 'complete' | 'truncated' | 'failed';
  isError: boolean;
  output: string;
  data: T;
  truncation: PtcTruncationInfo;
  error?: PtcToolError;
}

export interface PtcChildCallSummary {
  id: string;
  name: string;
  args?: unknown;
  status: 'completed' | 'failed' | 'cancelled' | 'unknown';
  durationMs?: number;
  isError?: boolean;
  outcomeUnknown?: boolean;
  error?: string;
  outputPreview?: string;
}

export interface PtcExecutionDetails {
  ptc: {
    version: 1;
    description: string;
    childCalls: PtcChildCallSummary[];
    retainedFacts: string[];
    fullOutputPath?: string;
  };
}

export interface CompactionBudgets {
  contextWindow: number;
  maxOutputTokens: number;
  lMax: number;
  softLine: number;
  hardLine: number;
  maxToolOutputTokens: number;
  providerInputLimit: number;
  keepRecentTokens: number;
  rebuildBudget: number;
  summaryBudget: number;
}

export interface ExternalizedOutputRef {
  version: 1;
  toolCallId: string;
  toolName: string;
  rawPath: string;
  readableJsonlPath?: string;
  originalBytes: number;
  contentSha256: string;
  complete: boolean;
}
