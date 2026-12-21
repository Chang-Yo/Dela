import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Message } from '@earendil-works/pi-ai';
import type { SessionManager as Manager } from '@earendil-works/pi-coding-agent';

const root = mkdtempSync(join(tmpdir(), 'dela-session-read-'));
const state = vi.hoisted(() => ({ db: null as Database.Database | null }));
vi.mock('electron', () => ({ app: { getPath: () => root }, shell: {} }));
vi.mock('../providers', () => ({
  llmProviders: () => [],
  usableLlmProviders: () => [],
}));
vi.mock('../environment', () => ({ agentEnvironment: () => ({}) }));

import { loadPi } from '../pi';
import { preloadPi } from '../session/store';
import { pageTurns, sessionTools, sessionTurns, type SessionTurn } from '../session-read';
import { coreSchema } from '../../data/schema';
import { computeCompactionBudgets } from '../../harness/compaction/budget';
import { externalizeLargeToolOutput } from '../../harness/compaction/output-externalizer';
import { estimateTextTokens } from '../../harness/token-estimate';
import { provideTestHostPorts } from '../../test/host-mock';

provideTestHostPorts({ database: () => state.db!, paths: { userData: () => root } });

let SessionManager: typeof Manager;
let clock = 1_000;

const user = (text: string, turnId: string, meta: object = {}): Message => ({
  role: 'user',
  content: `<dela-meta>${JSON.stringify({ turnId, body: text, ...meta })}</dela-meta>\n${text}`,
  timestamp: (clock += 1000),
});
const assistant = (
  text: string,
  stopReason: 'stop' | 'toolUse' | 'aborted' | 'error' = 'stop',
  extra: object = {},
) =>
  ({
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: '内部推理' },
      ...(text ? [{ type: 'text', text }] : []),
      ...(stopReason === 'toolUse'
        ? [
            {
              type: 'toolCall',
              id: `call-${clock}`,
              name: 'bash',
              arguments: { command: 'ls' },
            },
          ]
        : []),
    ],
    api: 'openai-completions',
    provider: 'dela',
    model: 'm',
    usage: {},
    stopReason,
    timestamp: (clock += 1000),
    ...extra,
  }) as unknown as Message;
const toolResult = (toolCallId: string): Message =>
  ({
    role: 'toolResult',
    toolCallId,
    toolName: 'bash',
    content: [{ type: 'text', text: '工具输出不该出现' }],
    isError: false,
    timestamp: (clock += 1000),
  }) as Message;

function toolTurn(manager: Manager, turnId: string, ask: string, answer: string) {
  manager.appendMessage(user(ask, turnId));
  const call = assistant('我先看看目录', 'toolUse');
  manager.appendMessage(call);
  const id = (call.content as { type: string; id?: string }[]).find(
    (block) => block.type === 'toolCall',
  )!.id!;
  manager.appendMessage(toolResult(id));
  return manager.appendMessage(assistant(answer));
}

beforeAll(async () => {
  await preloadPi();
  ({ SessionManager } = await loadPi());
});

afterAll(() =>
  rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 100,
  }),
);

describe('sessionTurns', () => {
  it('读当前分支原文：跨越多次压缩，不含被编辑重发放弃的分支，只留用户消息与最终回复', () => {
    const manager = SessionManager.inMemory(root);
    const first = toolTurn(manager, 't1', '列出文件', '有 a.md 和 b.md');
    manager.appendCompaction('摘要一', first, 1000);
    toolTurn(manager, 't2', '读 a.md', 'a.md 讲的是复习计划');
    const beforeEdit = manager.appendCompaction('摘要二', null, 1000);
    manager.appendMessage(user('旧的提问', 't3'));
    manager.appendMessage(assistant('旧的回答'));
    manager.branch(beforeEdit);
    manager.appendMessage(user('改过的提问', 't3b'));
    manager.appendMessage(assistant('新的回答'));

    const turns = sessionTurns(manager.getBranch());
    expect(
      turns.map(({ turnId, user, reply, status }) => ({
        turnId,
        user,
        reply,
        status,
      })),
    ).toEqual([
      {
        turnId: 't1',
        user: '列出文件',
        reply: '有 a.md 和 b.md',
        status: 'completed',
      },
      {
        turnId: 't2',
        user: '读 a.md',
        reply: 'a.md 讲的是复习计划',
        status: 'completed',
      },
      {
        turnId: 't3b',
        user: '改过的提问',
        reply: '新的回答',
        status: 'completed',
      },
    ]);
    const text = JSON.stringify(turns);
    expect(text).not.toContain('工具输出不该出现');
    expect(text).not.toContain('内部推理');
    expect(text).not.toContain('我先看看目录');
    expect(text).not.toContain('旧的');
  });

  it('如实标出停止、中断与运行中的轮次，没有最终回复时不拿中间文字顶替', () => {
    const manager = SessionManager.inMemory(root);
    manager.appendMessage(user('停下的', 's'));
    manager.appendMessage(assistant('写了一半', 'aborted'));
    manager.appendMessage(user('出错的', 'e'));
    manager.appendMessage(assistant('', 'error', { errorMessage: 'HTTP 401' }));
    manager.appendMessage(user('退出时在调工具', 'x'));
    manager.appendMessage(assistant('先调个工具', 'toolUse'));
    manager.appendMessage(user('正在跑的', 'r'));
    manager.appendMessage(assistant('中间说明', 'toolUse'));

    expect(sessionTurns(manager.getBranch(), 'r')).toMatchObject([
      { turnId: 's', status: 'stopped', reply: null },
      { turnId: 'e', status: 'interrupted', reply: null, error: 'HTTP 401' },
      { turnId: 'x', status: 'interrupted', reply: null },
      { turnId: 'r', status: 'running', reply: null },
    ]);
  });

  it('插队消息与所在轮共用 turnId，并进同一轮；附件、@ 引用与 # 会话只列名称', () => {
    const manager = SessionManager.inMemory(root);
    manager.appendMessage(
      user('先做 A', 't', {
        attachments: [{ id: 'x', name: '作业.pdf' }],
        sources: [{ key: '/p/a.md', title: '/p/a.md' }],
      }),
    );
    manager.appendMessage(assistant('在做 A'));
    manager.appendMessage(
      user('顺便做 B', 't', {
        images: [{ id: 'i', name: '截图.png' }],
        sessions: [{ id: 's2', title: '期中整理' }],
      }),
    );
    manager.appendMessage(assistant('A 和 B 都做完了'));

    expect(sessionTurns(manager.getBranch())).toEqual([
      {
        turnId: 't',
        at: expect.any(String),
        user: '先做 A\n\n顺便做 B',
        files: ['作业.pdf', '截图.png'],
        references: ['/p/a.md'],
        sessions: ['期中整理'],
        reply: 'A 和 B 都做完了',
        status: 'completed',
      },
    ]);
  });
});

describe('pageTurns', () => {
  const turn = (turnId: string, reply: string): SessionTurn => ({
    turnId,
    at: '',
    user: `问 ${turnId}`,
    reply,
    status: 'completed',
  });
  const turns = ['a', 'b', 'c', 'd', 'e'].map((id) => turn(id, `${id}`.repeat(40)));

  it('默认取最近的若干轮，按时间正序；有更早的轮次时给出续读用的 before', () => {
    expect(pageTurns(turns, { turns: 2 })).toMatchObject({
      turns: [{ turnId: 'd' }, { turnId: 'e' }],
      before: 'd',
    });
    expect(pageTurns(turns, { turns: 2, before: 'd' })).toMatchObject({
      turns: [{ turnId: 'b' }, { turnId: 'c' }],
      before: 'b',
    });
    const last = pageTurns(turns, { turns: 10, before: 'b' });
    expect(last.turns.map(({ turnId }) => turnId)).toEqual(['a']);
    expect(last.before).toBeUndefined();
  });

  it('超出总长度时少取几轮，续读能接上；单轮超长时截断并标出', () => {
    // 每轮 43 字，上限 100 只容得下两轮。
    const page = pageTurns(turns, { turns: 10 }, 100);
    expect(page.turns.map(({ turnId }) => turnId)).toEqual(['d', 'e']);
    expect(page.before).toBe('d');
    const next = pageTurns(turns, { turns: 10, before: page.before }, 100);
    expect(next.turns.map(({ turnId }) => turnId)).toEqual(['b', 'c']);
    expect(next.before).toBe('b');

    const huge = turn('h', '长'.repeat(5000));
    const [clipped] = pageTurns([huge], { turns: 1 }, 1000).turns;
    expect(clipped!.truncated).toBe(true);
    expect(clipped!.user).toBe('问 h');
    expect(clipped!.reply!.length).toBeLessThan(1100);
    expect(clipped!.reply).toContain('Truncated from 5000 characters.');
  });
});

describe('session_search / session_read', () => {
  const output = 'a'.repeat(35_000) + 'ExactMarker📄' + 'b'.repeat(36_000);
  const call = async (
    projectId: string | null,
    name: string,
    params: object,
    currentSessionId?: string,
  ) =>
    JSON.parse(
      (
        (
          await sessionTools(projectId, currentSessionId)
            .find((item) => item.name === name)!
            .execute('id', params as never, undefined, undefined, {} as never)
        ).content[0] as { text: string }
      ).text,
    );

  beforeAll(() => {
    state.db = new Database(':memory:');
    for (const table of coreSchema.tables) state.db.exec(table);
    const manager = SessionManager.create(root, join(root, 'sessions'));
    manager.appendMessage(user('复习哪些章节', 't1'));
    manager.appendMessage(assistant('第三到第五章'));
    const insert = state.db.prepare(
      `INSERT INTO sessions (id, project_id, file, title, message_count, archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
    );
    insert.run('s1', 'p1', manager.getSessionFile(), '复习计划', 0, '2026-11-01', '2026-11-03');
    insert.run('s2', 'p1', '', '复习归档', 1, '2026-11-01', '2026-11-04');
    insert.run('s3', 'p2', '', '复习别的项目', 0, '2026-11-01', '2026-11-05');
    insert.run('s4', 'p1', '', '期中整理', 0, '2026-11-01', '2026-11-02');
    const tools = SessionManager.create(root, join(root, 'sessions'));
    tools.appendMessage(user('Check logs', 'old'));
    tools.appendMessage(
      assistant('', 'toolUse', {
        content: [
          { type: 'thinking', thinking: 'internal' },
          { type: 'toolCall', id: 'raw', name: 'bash', arguments: { command: 'cat build.log' } },
          { type: 'toolCall', id: 'big', name: 'read', arguments: { path: 'large.json' } },
        ],
      }),
    );
    tools.appendMessage(toolResult('raw'));
    const saved = externalizeLargeToolOutput({
      sessionId: 's5',
      toolCallId: 'big',
      toolName: 'read',
      isLocalReadable: false,
      content: [{ type: 'text', text: output }],
    });
    tools.appendMessage({
      ...toolResult('big'),
      toolName: 'read',
      content: saved.content,
      details: saved.details,
    } as Message);
    tools.appendMessage(assistant('Logs checked'));
    tools.appendCompaction('摘要', null, 9_000);
    tools.appendMessage(user('Next check', 'new'));
    tools.appendMessage(assistant('完成'));
    insert.run('s5', 'tools', tools.getSessionFile(), '日志', 0, '2026-11-01', '2026-11-06');
    insert.run(
      's6',
      'tools',
      tools.getSessionFile(),
      '缺少原文件的副本',
      1,
      '2026-11-01',
      '2026-11-06',
    );
  });

  it('只在当前项目内按标题查找，不含归档会话，不带正文', async () => {
    expect(await call('p1', 'session_search', { query: '复习' })).toEqual([
      {
        sessionId: 's1',
        title: '复习计划',
        updatedAt: '2026-11-03',
        running: false,
      },
    ]);
    expect(
      (await call('p1', 'session_search', {})).map(
        ({ sessionId }: { sessionId: string }) => sessionId,
      ),
    ).toEqual(['s1', 's4']);
  });

  it('读本项目未归档的会话；归档、其他项目的会话与混用两种模式都拒绝', async () => {
    expect(await call('p1', 'session_read', { sessionId: 's1' })).toMatchObject({
      sessionId: 's1',
      title: '复习计划',
      turns: [
        {
          turnId: 't1',
          user: '复习哪些章节',
          reply: '第三到第五章',
          status: 'completed',
        },
      ],
    });
    await expect(call('p1', 'session_read', { sessionId: 's2' })).rejects.toThrow(
      'Conversation unavailable',
    );
    await expect(call('p1', 'session_read', { sessionId: 's3' })).rejects.toThrow(
      'Conversation unavailable',
    );
    await expect(
      call('p1', 'session_read', { sessionId: 's1', turnId: 't1', turns: 2 }),
    ).rejects.toThrow('Use turnId without turns or before');
  });

  it('按关键词查压缩前的原文、工具名、输入和完整输出，按最近命中轮次限制数量', async () => {
    const search = (query: string, turns?: number) =>
      call('tools', 'session_read', { sessionId: 's5', query, turns });
    expect((await search('LOG')).matches).toMatchObject([
      {
        turnId: 'old',
        at: expect.any(String),
        matchedIn: ['user', 'reply', 'tool'],
        userSnippet: 'Check logs',
        replySnippet: 'Logs checked',
        toolMatches: [
          { toolCallId: 'raw', name: 'bash', snippet: expect.stringContaining('build.log') },
        ],
      },
    ]);
    for (const query of ['BASH', '工具输出', 'exactmarker']) {
      expect((await search(query)).matches).toMatchObject([{ turnId: 'old', matchedIn: ['tool'] }]);
    }
    expect((await search('CHECK', 1)).matches).toMatchObject([{ turnId: 'new' }]);
    expect((await search('internal')).matches).toEqual([]);
    await expect(search('x'.repeat(201))).rejects.toThrow('200');
  });

  it('只有按轮请求工具时才返回调用与输出预览，默认读法保持原样', async () => {
    const params = { sessionId: 's5', turnId: 'old' };
    const plain = await call('tools', 'session_read', params);
    expect(plain.turns[0]).not.toHaveProperty('tools');
    const inspected = await call('tools', 'session_read', { ...params, includeTools: true });
    expect(inspected.turns[0].tools).toMatchObject([
      {
        toolCallId: 'raw',
        name: 'bash',
        inputPreview: expect.stringContaining('build.log'),
        outputPreview: '工具输出不该出现',
        isError: false,
      },
      {
        toolCallId: 'big',
        name: 'read',
        inputPreview: expect.stringContaining('large.json'),
        externalized: true,
      },
    ]);
    expect(JSON.stringify(inspected)).not.toContain('internal');
  });

  it('按工具调用 ID 从原文和外置文件分页读回完整结果', async () => {
    const read = (toolCallId: string, offset: number, limit?: number) =>
      call('tools', 'session_read', { sessionId: 's5', toolCallId, offset, limit });
    expect(await read('raw', 2, 2)).toMatchObject({
      found: true,
      text: '输出',
      nextOffset: 4,
      externalized: false,
    });
    const first = await read('big', 0, 64_000);
    expect(first).toMatchObject({ verified: true, externalized: true, nextOffset: 64_000 });
    const last = await read('big', first.nextOffset);
    expect(last.nextOffset).toBeNull();
    expect(first.text + last.text).toBe(output);
    expect((await read('missing', 0)).found).toBe(false);
  });

  it('按摘要前缀或完整摘要读取压缩前的输出，带调用编号时两者都须匹配', async () => {
    const digest = createHash('sha256').update(output).digest('hex');
    const read = (toolCallId: string) =>
      call('tools', 'session_read', {
        sessionId: 's5',
        toolCallId,
        offset: 35_000,
        limit: 12,
      });
    for (const toolCallId of ['sha256:' + digest, 'big#' + digest.slice(0, 32)])
      expect(await read(toolCallId)).toMatchObject({
        toolCallId,
        contentSha256: digest,
        verified: true,
        text: 'ExactMarker📄',
      });
    expect(await read('raw#' + digest)).toMatchObject({ found: false });
    expect(await read('big#' + '0'.repeat(16))).toMatchObject({ found: false });
  });

  it('小窗口下历史、工具预览、搜索和未外置的工具输出都按完整 JSON 限制大小', async () => {
    const manager = SessionManager.inMemory(root);
    let { maxToolOutputTokens } = computeCompactionBudgets(8192, 2048);
    const content = '查📄"\n'.repeat(4000);
    for (let i = 0; i < 10; i++) {
      manager.appendMessage(user(content, 't' + i));
      manager.appendMessage({
        ...toolResult('tool' + i),
        content: [{ type: 'text', text: content }],
      } as Message);
      manager.appendMessage(assistant(content));
    }
    const read = sessionTools('p1', 's1', () => maxToolOutputTokens, 'side').find(
      (tool) => tool.name === 'session_read',
    )!;
    const page = async (params: object) => {
      const result = await read.execute('id', params, undefined, undefined, {
        sessionManager: manager,
      } as never);
      const block = result.content[0]!;
      if (block.type !== 'text') throw new Error('Expected session JSON');
      if (maxToolOutputTokens > 64)
        expect(estimateTextTokens(block.text)).toBeLessThanOrEqual(maxToolOutputTokens);
      return JSON.parse(block.text);
    };
    const recent = await page({});
    expect(recent).toMatchObject({ before: 't9', turns: [{ turnId: 't9', truncated: true }] });
    expect((await page({ before: recent.before })).turns[0].turnId).toBe('t8');
    const detail = await page({ turnId: 't9', includeTools: true });
    expect(detail.turns[0].tools[0].toolCallId).toBe('tool9');
    const matches = await page({ query: '查' });
    expect(matches.matches[0].turnId).toBe('t9');
    const slice = await page({ toolCallId: 'tool9', limit: 64_000 });
    expect(slice.nextOffset).toBe(Array.from(slice.text).length);
    expect(slice.text).toBe(Array.from(content).slice(0, slice.nextOffset).join(''));
    maxToolOutputTokens = 0;
    await expect(page({ query: 'missing' })).rejects.toThrow('context');
    expect(await page({ toolCallId: 'tool9', offset: slice.nextOffset })).toEqual({
      found: true,
      budgetExhausted: true,
      nextOffset: slice.nextOffset,
    });
  });

  it('当前会话可以读自身，其他会话仍要在同一项目下才能搜索和取外置文件', async () => {
    await expect(call('p1', 'session_read', {})).rejects.toThrow('sessionId is required.');
    const self = await call('p1', 'session_read', { sessionId: 's5', query: 'logs' }, 's5');
    expect(self.matches).toMatchObject([{ turnId: 'old' }]);
    for (const params of [{ query: 'logs' }, { toolCallId: 'big' }]) {
      await expect(
        call('p1', 'session_read', { sessionId: 's5', ...params }, 's1'),
      ).rejects.toThrow('Conversation unavailable');
    }
  });

  it('归档会话可自查，外置文件缺失时明确区分预览和原文', async () => {
    externalizeLargeToolOutput({
      sessionId: 's6',
      toolCallId: 'big',
      toolName: 'read',
      content: [{ type: 'text', text: 'unrelated'.repeat(10000) }],
    });
    const search = await call(
      'tools',
      'session_read',
      { sessionId: 's6', query: 'unrelated' },
      's6',
    );
    expect(search.matches).toEqual([]);
    const preview = await call(
      'tools',
      'session_read',
      { sessionId: 's6', toolCallId: 'big' },
      's6',
    );
    expect(preview).toMatchObject({ externalized: true, verified: false, complete: false });
    expect(preview.text).toContain('session_read');
  });
});
