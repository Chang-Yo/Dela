import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, Context, Tool, Usage } from '@earendil-works/pi-ai';
import type { ProjectedSessionEntry, SessionEntry } from '@earendil-works/pi-coding-agent';
import compactionPrompt from '../../agent/prompts/compaction.md?raw';
import summaryPrefix from '../../agent/prompts/summary-prefix.md?raw';
import {
  cleanUserMessage,
  messageMetadata,
  withUserMetadata,
} from '../../agent/session/message-meta';
import type { CompactionBudgets } from '../contracts';
import {
  estimateJsonTextTokens,
  estimateTextTokens,
  shortenJsonText,
  sliceTextTokens,
} from '../token-estimate';
import { genuineUserRequest, iterateCompactionCandidates } from './history-reduction';

const appendixStart = '<dela-context-appendix version="1">';
const appendixEnd = '</dela-context-appendix>';
const headings = (text: string) => text.match(/^## .+$/gm) ?? [];
const requiredHeadings = headings(compactionPrompt);

export function summaryMessage(summary: string, timestamp: number) {
  return {
    role: 'user' as const,
    content: `${summaryPrefix.trim()}\n\n<summary>\n${summary}\n</summary>`,
    timestamp,
  };
}

export function preTurnBoundaries(entries: readonly ProjectedSessionEntry[]) {
  const boundaries: number[] = [];
  let ordinaryCount = 0;
  let summaryCount = 0;
  for (const [index, { sourceEntry }] of entries.entries()) {
    if (sourceEntry.type === 'compaction' || sourceEntry.type === 'branch_summary') {
      summaryCount++;
      continue;
    }
    if (sourceEntry.type !== 'message' || sourceEntry.message.role === 'system') continue;
    const { role } = sourceEntry.message;
    const priorItems = ordinaryCount + summaryCount;
    if (priorItems >= 2 && (role === 'user' || role === 'assistant')) boundaries.push(index);
    ordinaryCount++;
  }
  if (ordinaryCount === 0 || ordinaryCount + summaryCount < 2) return [];
  boundaries.push(entries.length);
  return boundaries;
}

function withoutAppendix(text: string) {
  return text.split(appendixStart, 1)[0]!.trim();
}

export function validateCheckpointSummary(text: string): {
  valid: boolean;
  schemaStatus: 'exact' | 'soft_fallback';
  cleaned: string;
} {
  const cleaned = withoutAppendix(text);
  const found = headings(cleaned);
  const exact =
    found.length === requiredHeadings.length &&
    found.every((heading, i) => heading === requiredHeadings[i]);
  return { valid: Boolean(cleaned), schemaStatus: exact ? 'exact' : 'soft_fallback', cleaned };
}

function lastRequests(requests: readonly string[]) {
  return requests
    .filter((request) => request.trim())
    .slice(-2)
    .map((request) => Array.from(request.slice(0, 2_000)).slice(0, 1_000).join(''));
}

export function extractCarryForwardUserRequests(
  previousSummary: string | undefined,
  coveredMessages: readonly AgentMessage[],
): string[] {
  const requests: string[] = [];
  const start = previousSummary?.lastIndexOf(appendixStart) ?? -1;
  if (previousSummary && start >= 0) {
    const line = previousSummary
      .slice(start + appendixStart.length)
      .trimStart()
      .split('\n', 1)[0]!;
    try {
      const prior = JSON.parse(line)?.recentUserRequests;
      if (Array.isArray(prior))
        requests.push(...prior.filter((request) => typeof request === 'string'));
    } catch {
      // 旧摘要的附录格式无法识别时，仍保留本次覆盖的用户原文。
    }
  }
  for (const message of coveredMessages) {
    const request = genuineUserRequest(message);
    if (request !== undefined) requests.push(request);
  }
  return lastRequests(requests);
}

export function coveredUserRequests(
  previousSummary: string | undefined,
  branch: SessionEntry[],
  covered: ProjectedSessionEntry[],
) {
  const metadata = messageMetadata(branch);
  return extractCarryForwardUserRequests(
    previousSummary,
    covered.flatMap(({ sourceEntry, messages }) =>
      messages.map((message) => withUserMetadata(message, metadata.get(sourceEntry.id))),
    ),
  );
}

export interface HostContext {
  sessionId: string;
  activeTasks?: readonly { id: string; kind: string; label: string }[];
  loadedSkills?: readonly string[];
  ptcStoreKeys?: readonly string[];
}

export const appendixTokenBudget = (budgets: CompactionBudgets) =>
  Math.min(480, Math.max(120, Math.floor(budgets.summaryBudget * 0.75)));

export function appendHostContextAppendix(
  summary: string,
  input: HostContext & {
    recentUserRequests: readonly string[];
    maxAppendixTokens?: number;
  },
): string {
  const { sessionId, maxAppendixTokens: limit = Infinity } = input;
  const prior = extractCarryForwardUserRequests(summary, []);
  const requests = lastRequests([...prior, ...input.recentUserRequests]);
  const activeTasks = input.activeTasks?.slice() ?? [];
  const loadedSkills = input.loadedSkills?.slice() ?? [];
  const ptcStoreKeys = input.ptcStoreKeys?.slice() ?? [];
  const body = withoutAppendix(summary);
  const render = (recentUserRequests: string[]) => {
    const context = JSON.stringify({
      recentUserRequests,
      activeTasks: activeTasks.length ? activeTasks : undefined,
      loadedSkills: loadedSkills.length ? loadedSkills : undefined,
      ptcStoreKeys: ptcStoreKeys.length ? ptcStoreKeys : undefined,
    }).replaceAll('<', '\\u003c');
    return [
      appendixStart,
      context,
      `Use session_read with sessionId ${JSON.stringify(sessionId)} for earlier turns and tool outputs.`,
      appendixEnd,
    ].join('\n');
  };
  // 预算包括附录在请求中再次转义的开销。优先保留当前任务和查回入口。
  const cost = (items: string[]) => estimateJsonTextTokens(render(items));
  if (cost([]) > limit) {
    for (const [index, task] of activeTasks.entries()) {
      activeTasks[index] = { ...task, label: shortenJsonText(task.label, 12) };
    }
  }
  for (const items of [ptcStoreKeys, loadedSkills, activeTasks]) {
    while (items.length && cost([]) > limit) items.pop();
  }
  if (cost([]) > limit) return body;
  let snippets = requests;
  if (cost(snippets) > limit) {
    snippets = [];
    for (let i = requests.length - 1; i >= 0; i--) {
      const request = requests[i]!;
      const used = cost(snippets);
      const room = limit - used;
      const share = room < 10 ? room : Math.floor(room / (i + 1));
      const size = (text: string) => cost([text, ...snippets]) - used;
      if (size(request) <= share) snippets.unshift(request);
      else {
        const text = sliceTextTokens(request, share, 'head', (part) => size(part + '…'));
        if (text.trim()) snippets.unshift(text + '…');
      }
    }
  }
  return body + '\n\n' + render(snippets);
}

export function shortenCheckpointSummary(
  summary: string,
  budgets: CompactionBudgets,
  overhead: number,
  host: HostContext,
) {
  const room = budgets.hardLine - overhead;
  const appendix = appendHostContextAppendix('', {
    ...host,
    recentUserRequests: [],
    maxAppendixTokens: Math.min(appendixTokenBudget(budgets), Math.floor(room / 2)),
  });
  const body = sliceTextTokens(
    summary,
    room - estimateJsonTextTokens(appendix),
    'head',
    estimateJsonTextTokens,
  ).trim();
  return body ? body + appendix : '';
}

export interface CheckpointRequest extends Context {
  mode: 'shared_prefix' | 'isolated';
  maxOutputTokens: number;
}

export type Summarize = (
  request: CheckpointRequest,
  signal: AbortSignal,
) => Promise<AssistantMessage | { text: string; usage?: Usage }>;

export async function generateCheckpointSummary(input: {
  messages: readonly AgentMessage[];
  budgets: CompactionBudgets;
  systemPrompt?: string;
  tools?: readonly Tool[];
  sharedMessages?: AgentMessage[];
  customInstructions?: string;
  summarize: Summarize;
  signal: AbortSignal;
}) {
  const { budgets, systemPrompt, tools, signal } = input;
  signal.throwIfAborted();
  const { convertToLlm, serializeConversation } = await import('@earendil-works/pi-coding-agent');
  signal.throwIfAborted();
  const candidates = iterateCompactionCandidates(input.messages, budgets.rebuildBudget);
  const previous = input.messages.findLast((message) => message.role === 'compactionSummary');
  const maxOutputTokens = Math.min(budgets.summaryBudget, budgets.maxOutputTokens);
  const maxRequestInputTokens = Math.max(1, budgets.providerInputLimit - maxOutputTokens);
  const timestamp = Date.now();
  const control = 'Return only the checkpoint. Do not call tools.';
  const isolatedRequest = (body: string, instructions: string): CheckpointRequest => ({
    mode: 'isolated',
    systemPrompt: compactionPrompt,
    messages: [
      {
        role: 'user',
        content: `<conversation>\n${body}\n</conversation>\n\n${instructions}${control}`,
        timestamp,
      },
    ],
    maxOutputTokens,
  });
  const requestTokens = (request: CheckpointRequest) => estimateTextTokens(JSON.stringify(request));
  const available = maxRequestInputTokens - requestTokens(isolatedRequest('', ''));
  if (available <= 0) throw new Error('Checkpoint prompt exceeds the input budget.');
  const custom = input.customInstructions?.trim();
  const instructions = custom
    ? sliceTextTokens(
        custom,
        available - Math.min(budgets.rebuildBudget, Math.floor(available / 2)) - 1,
        'head',
        estimateJsonTextTokens,
      ) + '\n'
    : '';
  const availableForBody = maxRequestInputTokens - requestTokens(isolatedRequest('', instructions));
  const incomplete = new Error('Checkpoint incomplete: output limit reached.');
  let lastError: unknown;
  const attempt = async (request: CheckpointRequest) => {
    signal.throwIfAborted();
    try {
      const result = await input.summarize(request, signal);
      signal.throwIfAborted();
      let text: string;
      if ('text' in result) text = result.text;
      else {
        if (result.stopReason === 'length') throw incomplete;
        if (
          result.stopReason === 'error' ||
          result.stopReason === 'aborted' ||
          result.stopReason === 'toolUse' ||
          result.content.some((block) => block.type === 'toolCall')
        ) {
          throw new Error(result.errorMessage ?? 'Expected a checkpoint without tool calls.');
        }
        text = result.content
          .flatMap((block) => (block.type === 'text' ? [block.text] : []))
          .join('');
      }
      const { valid, schemaStatus, cleaned } = validateCheckpointSummary(text);
      if (!valid) throw new Error('Empty checkpoint.');
      return { summary: cleaned, schemaStatus, mode: request.mode, usage: result.usage };
    } catch (error) {
      signal.throwIfAborted();
      if (error === incomplete && request.mode !== 'shared_prefix') throw error;
      lastError = error;
    }
  };

  let sharePrefix = Boolean(systemPrompt || tools?.length);
  let lastTranscript: string | undefined;
  const previousText = previous ? previous.summary + '\n\n' : '';
  for (const candidate of candidates) {
    const messages = candidate.map((message) =>
      message.role === 'user' ? cleanUserMessage(message) : message,
    );
    if (sharePrefix) {
      const shared: CheckpointRequest = {
        mode: 'shared_prefix',
        systemPrompt,
        tools: tools?.slice(),
        messages: [
          ...convertToLlm(input.sharedMessages ?? messages),
          { role: 'user', content: `${compactionPrompt}\n${instructions}${control}`, timestamp },
        ],
        maxOutputTokens,
      };
      if (requestTokens(shared) <= maxRequestInputTokens) {
        const result = await attempt(shared);
        if (result) return result;
      }
      sharePrefix = false;
    }
    const transcript = serializeConversation(
      convertToLlm(messages.filter((message) => message !== previous)),
    );
    if (transcript === lastTranscript || (!transcript && !previous)) continue;
    lastTranscript = transcript || lastTranscript || '';
    let prior = previousText;
    let recent = transcript;
    if (estimateJsonTextTokens(prior) + estimateJsonTextTokens(transcript) > availableForBody) {
      prior = shortenJsonText(prior, Math.floor(availableForBody * 0.4));
      recent = sliceTextTokens(
        transcript,
        availableForBody - estimateJsonTextTokens(prior),
        'tail',
        estimateJsonTextTokens,
      );
    }
    const isolated = await attempt(isolatedRequest(prior + recent, instructions));
    if (isolated) return isolated;
  }
  // 密集数字和标点可能每个字符都占一个 token。最后一次把 JSON 转义和请求外壳也算入字符预算。
  if (lastTranscript !== undefined) {
    const maxTotalChars = Math.max(
      64,
      maxRequestInputTokens -
        Array.from(compactionPrompt).length -
        Array.from(control).length -
        128,
    );
    const room = Math.min(
      maxTotalChars,
      maxRequestInputTokens - Array.from(JSON.stringify(isolatedRequest('', ''))).length,
    );
    if (room >= 64) {
      const jsonChars = (text: string) => Array.from(JSON.stringify(text)).length - 2;
      const guidance = custom
        ? sliceTextTokens(custom, Math.floor(room / 2) - 2, 'head', jsonChars) + '\n'
        : '';
      const bodyChars = room - jsonChars(guidance);
      const prior = shortenJsonText(previousText, Math.floor(bodyChars * 0.35), jsonChars);
      const recent = sliceTextTokens(
        lastTranscript,
        Math.floor(bodyChars * 0.65),
        'tail',
        jsonChars,
      );
      const result = await attempt(isolatedRequest(prior + recent, guidance));
      if (result) return result;
    }
  }
  throw lastError ?? new Error('No history to summarize.');
}
