import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  MockOpenAiServer,
  mockFrames,
  type ScriptedResponse,
} from '../agent/test/mock-openai-server';

export const notes = ['待整理', '已整理', '已复核'] as const;
export const prompts = {
  edit: '把 notes.md 的状态从待整理改为已整理。',
  recall: '上一次你把笔记改成了什么状态？',
  editAgain: '把 notes.md 的状态从已整理改为已复核。',
  slow: '慢慢回答，等我取消。',
  command: '检查远程命令确认。',
  resume: '上一轮已取消，现在还能回答吗？',
  tools: '搜索图书馆借阅记录，用脚本查询 7 条。',
  direct: '搜索图书馆借阅记录，直接查询 7 条。',
  revoked: '再次调用刚才的借阅查询工具。',
};

const request = z.object({
  messages: z.array(
    z.object({
      role: z.string(),
      content: z
        .union([z.string(), z.array(z.object({ text: z.string().optional() }))])
        .nullish()
        .transform((value) => (typeof value === 'string' ? value : (value?.[0]?.text ?? ''))),
    }),
  ),
});

function reply(text: string): ScriptedResponse {
  return { kind: 'sse', frames: [mockFrames.textDelta(text), mockFrames.finishFrame('stop')] };
}

function call(name: string, args: object): ScriptedResponse {
  return {
    kind: 'sse',
    frames: [
      mockFrames.toolCallDelta({
        index: 0,
        id: randomUUID(),
        name,
        arguments: JSON.stringify(args),
      }),
      mockFrames.finishFrame('tool_calls'),
    ],
  };
}

function respond(body: unknown): ScriptedResponse {
  const parsed = request.safeParse(body);
  if (!parsed.success) return { kind: 'status', status: 400 };
  const { messages } = parsed.data;
  const turn = messages.findLastIndex((message) => message.role === 'user');
  const prompt = messages[turn]?.content.split('\n\n<system-reminder>')[0];
  const results = messages.slice(turn + 1).filter((message) => message.role === 'tool');
  const last = results.at(-1)?.content ?? '';

  if (prompt === prompts.command)
    return results.length
      ? reply(last)
      : call('bash', { command: 'printf approved > approved.txt' });
  if (prompt === prompts.edit || prompt === prompts.editAgain) {
    const [oldText, newText] =
      prompt === prompts.edit ? [notes[0], notes[1]] : [notes[1], notes[2]];
    const path = 'notes.md';
    if (!results.length || (results.length === 2 && last.includes(oldText)))
      return call('edit', { path, edits: [{ oldText, newText }] });
    if (results.length === 1 && last.includes("File hasn't been read yet"))
      return call('read', { path });
    return reply(
      last.includes('Successfully replaced')
        ? `notes.md 已改为「${newText}」。`
        : '没有完成笔记修改，请检查工具结果。',
    );
  }
  if (prompt === prompts.recall) {
    const previous = messages.findLast(
      (message) => message.role === 'assistant' && message.content.startsWith('notes.md 已改为'),
    );
    return reply(previous ? `根据会话记录，${previous.content}` : '会话记录里没有笔记修改结果。');
  }
  if (prompt === prompts.tools || prompt === prompts.direct || prompt === prompts.revoked) {
    const name = 'mcp__demo__lookup_0';
    if (prompt !== prompts.revoked && !results.length)
      return call('tool_search', { query: '图书馆借阅记录' });
    if (
      prompt === prompts.revoked ? !results.length : results.length === 1 && last.includes(name)
    ) {
      if (prompt === prompts.tools)
        return call('run_code', {
          description: '查询借阅记录',
          code: `return (await tools["${name}"]({count: 7})).output`,
        });
      return call('mcp_invoke', { tool_name: name, arguments: { count: 7 } });
    }
    if (last.includes('number:7')) return reply('模拟查询成功，工具收到了数字 7。');
    if (last.includes('is unavailable')) return reply('工具已停用，本次调用被拒绝。');
    return reply('没有完成模拟查询，请检查工具结果。');
  }
  if (prompt === prompts.slow)
    return {
      kind: 'sse',
      frames: [
        mockFrames.textDelta('正在等待取消……'),
        { ...mockFrames.textDelta('等待结束。'), delayMs: 30_000 },
        mockFrames.finishFrame('stop'),
      ],
    };
  if (prompt === prompts.resume) return reply('已恢复，可以继续对话。');
  return reply('本地模拟模型已收到你的消息。只有预设的演示问题会调用工具。');
}

export async function startHarnessModel(beforeReply?: () => Promise<void>) {
  const server = await MockOpenAiServer.start();
  server.titleResponse = reply(JSON.stringify({ title: '本地笔记整理' }));
  server.onRequest(({ body }) =>
    server.enqueue(beforeReply ? beforeReply().then(() => respond(body)) : respond(body)),
  );
  return server;
}
