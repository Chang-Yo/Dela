import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { TextContent, ImageContent, ToolResultMessage } from '@earendil-works/pi-ai';
import { readUserMessage } from '../../agent/session/message-meta';
import { isJsonObject } from '../../config-files';
import { estimateMessageTokens } from './budget';

export function genuineUserRequest(message: AgentMessage) {
  if (message.role !== 'user') return undefined;
  const { text } = readUserMessage(message);
  if (!text.trim() || /^\s*\/compact(?:\s|$)/i.test(text)) return undefined;
  return text;
}

export function sanitizeConversationPairs(messages: readonly AgentMessage[]): AgentMessage[] {
  const repaired: AgentMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]!;
    if (message.role === 'toolResult') continue;
    if (message.role !== 'assistant') {
      repaired.push(message);
      continue;
    }
    const results = new Map<string, ToolResultMessage>();
    while (messages[i + 1]?.role === 'toolResult') {
      const result = messages[++i] as ToolResultMessage;
      if (!results.has(result.toolCallId)) results.set(result.toolCallId, result);
    }
    const paired = new Set<string>();
    const content = message.content.filter((block) => {
      if (block.type !== 'toolCall') return true;
      if (!results.has(block.id) || paired.has(block.id)) return false;
      paired.add(block.id);
      return true;
    });
    if (!paired.size && !content.some((block) => block.type === 'text' && block.text.trim()))
      continue;
    const stopReason =
      !paired.size && message.stopReason === 'toolUse' ? 'stop' : message.stopReason;
    repaired.push({ ...message, content, stopReason });
    for (const [id, result] of results) {
      if (paired.has(id)) repaired.push(result);
    }
  }
  return repaired;
}

function omitImages(message: AgentMessage): AgentMessage {
  if (message.role !== 'toolResult' && message.role !== 'user' && message.role !== 'custom')
    return message;
  if (
    typeof message.content === 'string' ||
    !message.content.some((block) => block.type === 'image')
  )
    return message;
  return {
    ...message,
    content: message.content.map((block: TextContent | ImageContent): TextContent =>
      block.type === 'image' ? { type: 'text', text: '[image omitted during compaction]' } : block,
    ),
  };
}

function omitOldResults(history: AgentMessage[]) {
  let turns = 0;
  const recent = history.findLastIndex(
    (message) => genuineUserRequest(message) !== undefined && ++turns === 2,
  );
  return history.map((message, index): AgentMessage => {
    if (index >= recent || message.role !== 'toolResult') return message;
    const ptc = isJsonObject(message.details) ? message.details.ptc : undefined;
    const facts =
      isJsonObject(ptc) && Array.isArray(ptc.retainedFacts)
        ? ptc.retainedFacts.filter((fact) => typeof fact === 'string')
        : [];
    const text = [
      '[Tool result omitted for compaction; recoverable via session_read]',
      ...facts,
    ].join('\n');
    return {
      ...message,
      content: [{ type: 'text', text }],
      details: facts.length ? { ptc: { retainedFacts: facts } } : undefined,
    };
  });
}

function reduceMiddle(history: AgentMessage[], tokenBudget: number) {
  const groups: AgentMessage[][] = [];
  for (const message of history) {
    if (message.role === 'toolResult') groups.at(-1)!.push(message);
    else groups.push([message]);
  }
  const costs = groups.map((group) =>
    group.reduce((sum, message) => sum + estimateMessageTokens(message), 0),
  );
  const excess = costs.reduce((sum, cost) => sum + cost, 0) - tokenBudget;
  if (excess <= 0) return history;

  const middle = Math.floor(groups.length / 2);
  const order: number[] = [];
  const savings = [0];
  for (let i = 0; i < groups.length; i++) {
    const index = middle + (i % 2 ? -Math.ceil(i / 2) : i / 2);
    if (index === 0 || genuineUserRequest(groups[index]![0]!) !== undefined) continue;
    order.push(index);
    savings.push(savings.at(-1)! + costs[index]!);
  }
  let low = 0;
  let high = order.length;
  while (low < high) {
    const count = Math.floor((low + high) / 2);
    if (savings[count]! >= excess) high = count;
    else low = count + 1;
  }
  const removed = new Set(order.slice(0, low));
  return groups.filter((_, index) => !removed.has(index)).flat();
}

function userOnly(history: readonly AgentMessage[], tokenBudget: number) {
  const requests: AgentMessage[] = [];
  let remaining = tokenBudget;
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i]!;
    const text = genuineUserRequest(message);
    if (text === undefined) continue;
    const user = { role: 'user' as const, content: text, timestamp: message.timestamp };
    const cost = estimateMessageTokens(user);
    if (cost > remaining) {
      if (requests.length) break;
      const chars = Array.from(text.slice(0, Math.max(256, tokenBudget) * 4));
      let low = 0;
      let high = chars.length;
      while (low < high) {
        const end = Math.ceil((low + high) / 2);
        user.content = chars.slice(0, end).join('');
        if (estimateMessageTokens(user) > remaining) high = end - 1;
        else low = end;
      }
      user.content = chars.slice(0, low).join('');
      requests.push(user);
      break;
    }
    requests.push(user);
    remaining -= cost;
  }
  return requests.reverse();
}

export function* iterateCompactionCandidates(
  messages: readonly AgentMessage[],
  tokenBudget: number,
) {
  const full = sanitizeConversationPairs(messages).map(omitImages);
  yield full;
  const reduced = omitOldResults(full);
  yield reduced;
  yield reduceMiddle(reduced, tokenBudget);
  yield userOnly(messages, tokenBudget);
}

export function buildCompactionCandidates(
  messages: readonly AgentMessage[],
  tokenBudget: number,
): AgentMessage[][] {
  return Array.from(iterateCompactionCandidates(messages, tokenBudget));
}
