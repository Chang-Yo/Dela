/**
 * 跨会话读取：session_search 按标题找同项目的会话，session_read 按轮读当前分支的原文。
 * 只给用户消息与最终回复，不含工具调用、工具输出和推理；附件与 @ 引用只列名称。
 */
import type { AssistantMessage, JsonValue } from '@earendil-works/pi-ai';
import type { SessionEntry, ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { TaskNoticeDetails } from '../protocol/agent';
import { hostPorts } from '../ports';
import { sessionBranch, sessionRunning } from './session/live';
import { textOf, TASK_NOTICE } from './session/projection';
import { messageMetadata, readUserMessage } from './session/message-meta';
import { listSessions } from './session/store';

export type SessionTurnStatus = 'completed' | 'stopped' | 'interrupted' | 'running';

export interface SessionTurn {
  turnId: string;
  at: string;
  user: string;
  files?: string[];
  references?: string[];
  sessions?: string[];
  /** 最终回复正文；没有最终回复（停止、中断、运行中或只有工具调用）时为 null，不拿中间文字顶替。 */
  reply: string | null;
  status: SessionTurnStatus;
  error?: string;
  truncated?: true;
}

const READ_LIMIT = 20_000;

export function sessionTurns(branch: SessionEntry[], runningTurn?: string): SessionTurn[] {
  const turns: { turn: SessionTurn; last?: AssistantMessage }[] = [];
  const metadata = messageMetadata(branch);
  for (const entry of branch) {
    if (entry.type === 'custom_message' && entry.customType === TASK_NOTICE) {
      const { turnId } = entry.details as TaskNoticeDetails;
      if (turnId && turns.at(-1)?.turn.turnId !== turnId)
        turns.push({
          turn: {
            turnId,
            at: entry.timestamp,
            user: textOf(entry.content),
            reply: null,
            status: 'interrupted',
          },
        });
      continue;
    }
    if (entry.type !== 'message') continue;
    const { message } = entry;
    if (message.role === 'user') {
      const { meta, text } = readUserMessage(message, metadata.get(entry.id));
      const turnId = meta.turnId ?? entry.id;
      const files = [...(meta.images ?? []), ...(meta.attachments ?? [])].map(({ name }) => name);
      const references = [
        ...(meta.sources ?? []).map(({ key }) => key),
        ...(meta.materials ?? []).map(({ label, title }) => label + ' · ' + title),
      ];
      const sessions = (meta.sessions ?? []).map(({ title }) => title);
      const current = turns.at(-1)?.turn;
      if (current?.turnId === turnId) {
        current.user = [current.user, text].filter(Boolean).join('\n\n');
        if (files.length) current.files = [...(current.files ?? []), ...files];
        if (references.length) current.references = [...(current.references ?? []), ...references];
        if (sessions.length) current.sessions = [...(current.sessions ?? []), ...sessions];
        continue;
      }
      turns.push({
        turn: {
          turnId,
          at: new Date(message.timestamp).toISOString(),
          user: text,
          ...(files.length ? { files } : {}),
          ...(references.length ? { references } : {}),
          ...(sessions.length ? { sessions } : {}),
          reply: null,
          status: 'interrupted',
        },
      });
    } else if (message.role === 'assistant') {
      const current = turns.at(-1);
      if (current) current.last = message;
    }
  }
  return turns.map(({ turn, last }) => {
    if (turn.turnId === runningTurn) return { ...turn, status: 'running' };
    if (last?.stopReason === 'aborted') return { ...turn, status: 'stopped' };
    if (last?.stopReason === 'error')
      return {
        ...turn,
        status: 'interrupted',
        error: last.errorMessage ?? 'Unknown error',
      };
    if (!last || last.stopReason === 'toolUse') return turn;
    const reply = last.content.flatMap((block) => (block.type === 'text' ? [block.text] : []));
    return {
      ...turn,
      status: 'completed',
      reply: reply.join('\n\n').trim() || null,
    };
  });
}

const sizeOf = (turn: SessionTurn) => turn.user.length + (turn.reply?.length ?? 0);

function cut(text: string, room: number) {
  return text.length <= room
    ? text
    : `${text.slice(0, room)}… [Truncated from ${text.length} characters.]`;
}

function clip(turn: SessionTurn, limit: number): SessionTurn {
  if (sizeOf(turn) <= limit) return turn;
  const user = cut(turn.user, Math.max(limit - (turn.reply?.length ?? 0), limit / 4));
  const reply = turn.reply === null ? null : cut(turn.reply, Math.max(0, limit - user.length));
  return { ...turn, user, reply, truncated: true };
}

export type ReadOptions = { turnId: string } | { turns?: number; before?: string };

export function pageTurns(
  turns: SessionTurn[],
  options: ReadOptions,
  limit = READ_LIMIT,
): { turns: SessionTurn[]; before?: string } {
  if ('turnId' in options) {
    const turn = turns.find((item) => item.turnId === options.turnId);
    if (!turn) throw new Error(`Turn not found on this branch: ${options.turnId}`);
    return { turns: [clip(turn, limit)] };
  }
  const end = options.before
    ? turns.findIndex((item) => item.turnId === options.before)
    : turns.length;
  if (end < 0) throw new Error(`Turn not found on this branch: ${options.before}`);
  const picked: SessionTurn[] = [];
  let used = 0;
  let start = end;
  while (start > 0 && picked.length < (options.turns ?? 10)) {
    const turn = turns[start - 1]!;
    if (picked.length && used + sizeOf(turn) > limit) break;
    const fitted = clip(turn, limit - used);
    picked.unshift(fitted);
    used += sizeOf(fitted);
    start -= 1;
  }
  return {
    turns: picked,
    ...(start > 0 ? { before: turns[start]!.turnId } : {}),
  };
}

function readableSession(id: string, projectId: string | null) {
  const found = hostPorts()
    .database()
    .prepare(
      'SELECT title FROM sessions WHERE id=? AND project_id IS ? AND archived = 0 AND sidechat_start IS NULL',
    )
    .get(id, projectId) as { title: string } | undefined;
  if (!found) throw new Error('Conversation unavailable in this project. Use session_search.');
  return found;
}

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  structuredContent: value as JsonValue,
  details: undefined,
});

const schema = (value: object) => value as unknown as ToolDefinition['parameters'];

export function sessionTools(projectId: string | null): ToolDefinition[] {
  return [
    {
      name: 'session_search',
      label: 'session_search',
      outputSchema: schema({
        type: 'array',
        items: { type: 'object', additionalProperties: true },
      }),
      description:
        'Find non-archived project conversations by title, most recently updated first. Use session_read for their text.',
      parameters: schema({
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Title substring. Omit to list recent conversations.',
          },
          limit: { type: 'integer', minimum: 1, maximum: 100 },
        },
      }),
      execute: async (_id, params: { query?: string; limit?: number }) =>
        json(
          listSessions(projectId, params.query ?? '')
            .slice(0, params.limit ?? 20)
            .map(({ id, title, updatedAt }) => ({
              sessionId: id,
              title,
              updatedAt,
              running: sessionRunning(id),
            })),
        ),
    },
    {
      name: 'session_read',
      label: 'session_read',
      outputSchema: schema({ type: 'object', additionalProperties: true }),
      description: `Read user messages and final replies from a project conversation, including compacted turns.
Use turns (default 10) and before to page backward, or turnId alone for a single turn.`,
      parameters: schema({
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          turns: { type: 'integer', minimum: 1, maximum: 50 },
          before: {
            type: 'string',
            description: 'Cursor for earlier turns.',
          },
          turnId: {
            type: 'string',
            description: 'Read one turn. Use without turns or before.',
          },
        },
        required: ['sessionId'],
      }),
      execute: async (
        _id,
        params: {
          sessionId: string;
          turns?: number;
          before?: string;
          turnId?: string;
        },
      ) => {
        if (params.turnId && (params.turns !== undefined || params.before))
          throw new Error('Use turnId without turns or before.');
        const { title } = readableSession(params.sessionId, projectId);
        const { branch, runningTurn } = sessionBranch(params.sessionId);
        const page = pageTurns(
          sessionTurns(branch, runningTurn),
          params.turnId
            ? { turnId: params.turnId }
            : { turns: params.turns, before: params.before },
        );
        return json({ sessionId: params.sessionId, title, ...page });
      },
    },
  ];
}
