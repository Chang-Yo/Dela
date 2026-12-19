import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, Context, Tool, Usage } from '@earendil-works/pi-ai';
import type { ProjectedSessionEntry, SessionEntry } from '@earendil-works/pi-coding-agent';
import compactionPrompt from '../../agent/prompts/compaction.md?raw';
import {
  cleanUserMessage,
  messageMetadata,
  withUserMetadata,
} from '../../agent/session/message-meta';
import type { CompactionBudgets } from '../contracts';
import { genuineUserRequest, iterateCompactionCandidates } from './history-reduction';

const appendixStart = '<dela-context-appendix version="1">';
const appendixEnd = '</dela-context-appendix>';
const headings = (text: string) => text.match(/^## .+$/gm) ?? [];
const requiredHeadings = headings(compactionPrompt);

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

export function appendHostContextAppendix(
  summary: string,
  input: HostContext & { recentUserRequests: readonly string[] },
): string {
  const { sessionId, activeTasks, loadedSkills, ptcStoreKeys } = input;
  const prior = extractCarryForwardUserRequests(summary, []);
  const context = JSON.stringify({
    recentUserRequests: lastRequests([...prior, ...input.recentUserRequests]),
    activeTasks: activeTasks?.length ? activeTasks : undefined,
    loadedSkills: loadedSkills?.length ? loadedSkills : undefined,
    ptcStoreKeys: ptcStoreKeys?.length ? ptcStoreKeys : undefined,
  }).replaceAll('<', '\\u003c');
  return [
    withoutAppendix(summary),
    '',
    appendixStart,
    context,
    `Earlier turns and externalized tool outputs remain searchable via session_read with sessionId ${JSON.stringify(sessionId)} (supports query, turnId, includeTools, and toolCallId).`,
    appendixEnd,
  ].join('\n');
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
  const control = [
    input.customInstructions?.trim(),
    'Return only the checkpoint. Do not call tools.',
  ]
    .filter(Boolean)
    .join('\n');
  const timestamp = Date.now();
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
      if (error === incomplete) throw error;
      lastError = error;
    }
  };

  let sharePrefix = Boolean(systemPrompt || tools?.length);
  let lastTranscript: string | undefined;
  for (const candidate of candidates) {
    const messages = convertToLlm(
      candidate.map((message) => (message.role === 'user' ? cleanUserMessage(message) : message)),
    );
    if (sharePrefix) {
      const shared = await attempt({
        mode: 'shared_prefix',
        systemPrompt,
        tools: tools?.slice(),
        messages: [
          ...(input.sharedMessages ? convertToLlm(input.sharedMessages) : messages),
          { role: 'user', content: `${compactionPrompt}\n${control}`, timestamp },
        ],
        maxOutputTokens,
      });
      if (shared) return shared;
      sharePrefix = false;
    }
    const transcript = serializeConversation(messages);
    if (transcript === lastTranscript || !transcript) continue;
    lastTranscript = transcript;
    const prior = previous && !candidate.includes(previous) ? previous.summary + '\n\n' : '';
    const isolated = await attempt({
      mode: 'isolated',
      systemPrompt: compactionPrompt,
      messages: [
        {
          role: 'user',
          content: `<conversation>\n${prior}${transcript}\n</conversation>\n\n${control}`,
          timestamp,
        },
      ],
      maxOutputTokens,
    });
    if (isolated) return isolated;
  }
  throw lastError ?? new Error('No history to summarize.');
}
