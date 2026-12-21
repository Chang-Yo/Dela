import { createHash } from 'node:crypto';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { Tool, Usage } from '@earendil-works/pi-ai';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { CompactionBudgets } from '../contracts';
import { estimateTextTokens } from '../token-estimate';
import { estimateMessageTokens, TOOL_RESULT_SOFT_WATERMARK_BYTES } from './budget';
import {
  appendHostContextAppendix,
  appendixTokenBudget,
  coveredUserRequests,
  generateCheckpointSummary,
  type HostContext,
  type Summarize,
} from './checkpoint';

const retryDelays = [60_000, 300_000, 900_000];

interface Prefix {
  firstKeptEntryId: string;
  coveredCount: number;
  coveredLastEntryId: string;
  prefixDigest: string;
}

export interface ReadyCompactionArtifact extends Prefix {
  summaryWithAppendix: string;
  tokensBefore: number;
  estimatedTokensAfter: number;
  usage?: Usage;
}

type Adoption =
  | { adopted: true; artifact: ReadyCompactionArtifact; retainedTailCount: number }
  | { adopted: false; reason: string };

export interface AdoptionOptions {
  overheadTokens?: number;
  hostContext?: HostContext;
  measureAdoptedTokens?(summaryWithAppendix: string, tailEntries: readonly SessionEntry[]): number;
}

type BackgroundState =
  | { status: 'idle' | 'disposed' }
  | { status: 'in_flight'; prefix: Prefix; controller: AbortController; done: Promise<void> }
  | { status: 'ready'; artifact: ReadyCompactionArtifact; coveredTokens: number };

interface StartInput extends Omit<HostContext, 'sessionId'> {
  branchEntries: readonly SessionEntry[];
  footprint: { inputTokens: number; toolResultTextBytes: number };
  budgets: CompactionBudgets;
  sharedPrefix?(
    messages: AgentMessage[],
  ): { systemPrompt: string; tools: Tool[]; messages: AgentMessage[] } | undefined;
}

function entryTokens(entry: SessionEntry) {
  if (entry.type === 'message')
    return entry.message.role === 'system' ? 0 : estimateMessageTokens(entry.message);
  if (entry.type === 'custom_message') return estimateTextTokens(JSON.stringify(entry.content));
  if (entry.type === 'branch_summary') return estimateTextTokens(entry.summary);
  return 0;
}

function canStartTail(entry: SessionEntry) {
  return (
    entry.type === 'message' &&
    (entry.message.role === 'user' || entry.message.role === 'assistant')
  );
}

function activePrefix(entries: readonly SessionEntry[], end: number, lastCompaction: number) {
  const previous = entries[lastCompaction];
  // Pi 把压缩记录追加在上次保留的消息之后。下一份摘要也要覆盖这些消息。
  const start =
    previous?.type === 'compaction'
      ? entries.findIndex((entry) => entry.id === previous.firstKeptEntryId)
      : 0;
  return entries.slice(Math.max(0, start), end);
}

function digestPrefix(entries: readonly SessionEntry[]) {
  const hash = createHash('sha256');
  for (const entry of entries)
    hash.update(JSON.stringify([entry.id, entry.type, entry])).update('\n');
  return 'sha256:' + hash.digest('hex');
}

export function prepareBackgroundCut(
  branchEntries: readonly SessionEntry[],
  budgets: CompactionBudgets,
) {
  const lastCompaction = branchEntries.findLastIndex((entry) => entry.type === 'compaction');
  let retainedTokens = 0;
  for (let i = branchEntries.length - 1; i > lastCompaction; i--) {
    const entry = branchEntries[i]!;
    retainedTokens += entryTokens(entry);
    if (retainedTokens < budgets.keepRecentTokens || !canStartTail(entry)) continue;
    let messages = 0;
    for (let j = lastCompaction + 1; j < i && messages < 2; j++) {
      const item = branchEntries[j]!;
      if (item.type === 'message' && item.message.role !== 'system') messages++;
    }
    if (messages < 2) return undefined;
    const prefix = activePrefix(branchEntries, i, lastCompaction);
    return {
      firstKeptEntryIndex: i,
      firstKeptEntryId: entry.id,
      coveredCount: i - lastCompaction - 1,
      coveredLastEntryId: branchEntries[i - 1]!.id,
      prefixDigest: digestPrefix(prefix),
      prefix,
      retainedTokens,
    };
  }
  return undefined;
}

function matchPrefix(entries: readonly SessionEntry[], prefix: Prefix) {
  const lastCompaction = entries.findLastIndex((entry) => entry.type === 'compaction');
  const coveredEnd = entries.findIndex((entry) => entry.id === prefix.coveredLastEntryId);
  const kept = entries.findIndex((entry) => entry.id === prefix.firstKeptEntryId);
  if (coveredEnd <= lastCompaction || kept !== coveredEnd + 1 || !canStartTail(entries[kept]!)) {
    return 'branch_diverged';
  }
  if (digestPrefix(activePrefix(entries, kept, lastCompaction)) !== prefix.prefixDigest) {
    return 'prefix_digest_mismatch';
  }
  for (let i = kept; i < entries.length; i++) {
    if (entries[i]!.parentId !== entries[i - 1]!.id) return 'branch_diverged';
  }
  return kept;
}

export class BackgroundCompactor {
  private state: BackgroundState = { status: 'idle' };
  private failures = 0;
  private retryAt = 0;

  constructor(private readonly options: { sessionId: string; summarize: Summarize }) {}

  maybeStart(input: StartInput): boolean {
    const { footprint, budgets, branchEntries } = input;
    if (this.state.status !== 'idle' || Date.now() < this.retryAt) return false;
    if (
      footprint.inputTokens <= budgets.softLine &&
      footprint.toolResultTextBytes <= TOOL_RESULT_SOFT_WATERMARK_BYTES
    )
      return false;
    const cut = prepareBackgroundCut(branchEntries, budgets);
    if (!cut) return false;
    const { prefix, retainedTokens, firstKeptEntryIndex: _index, ...boundary } = cut;
    const controller = new AbortController();
    const done = this.prepare(
      input,
      boundary,
      structuredClone(prefix),
      retainedTokens,
      controller.signal,
    ).then(
      (ready) => {
        if (controller.signal.aborted) return;
        this.state = { status: 'ready', ...ready };
        this.failures = 0;
        this.retryAt = 0;
      },
      () => {
        if (controller.signal.aborted) return;
        this.state = { status: 'idle' };
        this.retryAt = Date.now() + retryDelays[Math.min(this.failures, retryDelays.length - 1)]!;
        this.failures++;
      },
    );
    this.state = { status: 'in_flight', prefix: boundary, controller, done };
    return true;
  }

  private async prepare(
    input: StartInput,
    boundary: Prefix,
    snapshot: SessionEntry[],
    retainedTokens: number,
    signal: AbortSignal,
  ) {
    const { buildSessionProjection } = await import('@earendil-works/pi-coding-agent');
    signal.throwIfAborted();
    const projection = buildSessionProjection(snapshot);
    const messages = projection.messages.filter((message) => message.role !== 'system');
    const previous = snapshot.findLast((entry) => entry.type === 'compaction');
    const recentUserRequests = coveredUserRequests(previous?.summary, snapshot, projection.entries);
    const coveredTokens = messages.reduce(
      (sum, message) => sum + estimateMessageTokens(message),
      0,
    );
    const shared = input.sharedPrefix?.(messages);
    const { summary, usage } = await generateCheckpointSummary({
      messages,
      budgets: input.budgets,
      systemPrompt: shared?.systemPrompt,
      tools: shared?.tools,
      sharedMessages: shared?.messages,
      summarize: this.options.summarize,
      signal,
    });
    const summaryWithAppendix = appendHostContextAppendix(summary, {
      maxAppendixTokens: appendixTokenBudget(input.budgets),
      sessionId: this.options.sessionId,
      recentUserRequests,
      activeTasks: input.activeTasks,
      loadedSkills: input.loadedSkills,
      ptcStoreKeys: input.ptcStoreKeys,
    });
    return {
      coveredTokens,
      artifact: {
        ...boundary,
        summaryWithAppendix,
        tokensBefore: input.footprint.inputTokens,
        estimatedTokensAfter: estimateTextTokens(summaryWithAppendix) + retainedTokens,
        usage,
      },
    };
  }

  get ready() {
    return this.state.status === 'ready';
  }

  tryAdoptReady(
    currentBranchEntries: readonly SessionEntry[],
    budgets?: CompactionBudgets,
    options?: AdoptionOptions,
  ): Adoption {
    if (this.state.status !== 'ready') return { adopted: false, reason: 'not_ready' };
    const { artifact, coveredTokens } = this.state;
    this.state = { status: 'idle' };
    const kept = matchPrefix(currentBranchEntries, artifact);
    if (typeof kept === 'string') return { adopted: false, reason: kept };
    const summaryWithAppendix = options?.hostContext
      ? appendHostContextAppendix(artifact.summaryWithAppendix, {
          ...options.hostContext,
          maxAppendixTokens: budgets && appendixTokenBudget(budgets),
          recentUserRequests: [],
        })
      : artifact.summaryWithAppendix;
    const summaryTokens = estimateTextTokens(summaryWithAppendix);
    const tail = currentBranchEntries.slice(kept);
    const estimatedTokensAfter =
      options?.measureAdoptedTokens?.(summaryWithAppendix, tail) ??
      tail.reduce(
        (sum, entry) => sum + entryTokens(entry),
        summaryTokens + (options?.overheadTokens ?? 0),
      );
    if (budgets && estimatedTokensAfter > budgets.hardLine)
      return { adopted: false, reason: 'exceeds_budget' };
    if (summaryTokens >= coveredTokens) return { adopted: false, reason: 'no_token_reduction' };
    return {
      adopted: true,
      artifact: { ...artifact, summaryWithAppendix, estimatedTokensAfter },
      retainedTailCount: tail.length,
    };
  }

  async awaitInFlightIfMatching(
    currentBranchEntries: readonly SessionEntry[],
    timeoutMs = 30_000,
    budgets?: CompactionBudgets,
    options?: () => AdoptionOptions,
  ): Promise<Adoption> {
    const job = this.state;
    const adopt = () => this.tryAdoptReady(currentBranchEntries, budgets, options?.());
    if (job.status !== 'in_flight') return adopt();
    const match = matchPrefix(currentBranchEntries, job.prefix);
    if (typeof match === 'string') {
      this.cancel();
      return { adopted: false, reason: match };
    }
    let timer: NodeJS.Timeout | undefined;
    try {
      const timedOut = await Promise.race([
        job.done,
        new Promise<true>((resolve) => {
          timer = setTimeout(() => resolve(true), timeoutMs);
        }),
      ]);
      if (timedOut) return { adopted: false, reason: 'timeout' };
      if (job.controller.signal.aborted) return { adopted: false, reason: 'cancelled' };
      return adopt();
    } finally {
      clearTimeout(timer);
    }
  }

  cancel() {
    if (this.state.status === 'disposed') return;
    if (this.state.status === 'in_flight') this.state.controller.abort();
    this.state = { status: 'idle' };
  }

  dispose() {
    this.cancel();
    this.state = { status: 'disposed' };
  }
}
