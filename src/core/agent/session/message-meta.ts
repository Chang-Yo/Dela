import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { SessionEntry, SessionManager } from '@earendil-works/pi-coding-agent';
import type { ImageContent, TextContent, UserMessage } from '@earendil-works/pi-ai';
import type { WorkspaceChat } from '../../protocol/agent';

export const USER_META = 'dela-user-meta';
const META_PREFIX = '<dela-meta>';
const META_SUFFIX = '</dela-meta>\n';

export type UserMessageMeta = Omit<Partial<WorkspaceChat['messages'][number]>, 'attachments'> & {
  body?: string;
  attachments?: { id?: string; name: string; path?: string; kind?: 'text' | 'document' }[];
};

export const textOf = (content: string | (TextContent | ImageContent)[]) =>
  typeof content === 'string'
    ? content
    : content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');

export const encodeMeta = (meta: UserMessageMeta & { turnId: string }) =>
  `${META_PREFIX}${JSON.stringify(meta)}${META_SUFFIX}`;

export function splitMeta(text: string): { meta: UserMessageMeta; text: string; prompt: string } {
  const unchanged = { meta: {}, text, prompt: text };
  if (!text.startsWith(META_PREFIX)) return unchanged;
  const end = text.indexOf(META_SUFFIX);
  if (end < 0) return unchanged;
  try {
    const meta = JSON.parse(text.slice(META_PREFIX.length, end)) as UserMessageMeta;
    if (!meta || (typeof meta.turnId !== 'string' && typeof meta.body !== 'string'))
      return unchanged;
    return { meta, text: meta.body ?? '', prompt: text.slice(end + META_SUFFIX.length) };
  } catch {
    return unchanged;
  }
}

export function cleanUserMessage(message: UserMessage, prefix = ''): UserMessage {
  if (typeof message.content === 'string') {
    const { prompt } = splitMeta(message.content);
    return prompt !== message.content ? { ...message, content: prefix + prompt } : message;
  }
  const first = message.content[0];
  if (first?.type !== 'text') return message;
  const { prompt } = splitMeta(first.text);
  return prompt !== first.text
    ? { ...message, content: [{ ...first, text: prefix + prompt }, ...message.content.slice(1)] }
    : message;
}

export function messageMetadata(entries: SessionEntry[]) {
  return new Map(
    entries
      .filter((entry) => entry.type === 'custom' && entry.customType === USER_META)
      .map((entry) => [entry.parentId, entry]),
  );
}

// 界面副本携带元数据，Pi 的消息与模型正文保持独立。
export function withUserMetadata(message: AgentMessage, metadata?: SessionEntry): AgentMessage {
  return message.role === 'user' && metadata?.type === 'custom' && metadata.customType === USER_META
    ? Object.assign({ ...message }, { delaMeta: metadata.data as UserMessageMeta })
    : message;
}

export function readUserMessage(message: UserMessage, metadata?: SessionEntry) {
  const decorated = withUserMetadata(message, metadata) as UserMessage & {
    delaMeta?: UserMessageMeta;
  };
  const meta = decorated.delaMeta;
  return meta
    ? { meta, text: meta.body ?? textOf(message.content) }
    : splitMeta(textOf(message.content));
}

// 旧记录保留界面信息，追加的上下文编辑同时供普通请求与压缩使用。
export function cleanSessionHistory(manager: SessionManager): boolean {
  let changed = false;
  for (const { sourceEntry, messages } of manager.buildSessionProjection().entries) {
    if (sourceEntry.type !== 'message') continue;
    const message = messages[0];
    if (message?.role !== 'user') continue;
    const clean = cleanUserMessage(message);
    if (clean === message) continue;
    manager.appendContextEdit(sourceEntry.id, { content: clean.content });
    changed = true;
  }
  return changed;
}
