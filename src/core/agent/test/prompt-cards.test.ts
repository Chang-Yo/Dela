import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { reply, toolCall } from '../../test/mock-model';
import { loadPi, openPiSession, type OpenSessionInput } from '../pi';
import systemPrompt from '../prompts/system.md?raw';
import compactionPrompt from '../prompts/compaction.md?raw';
import summaryPrefix from '../prompts/summary-prefix.md?raw';
import { MockOpenAiServer, mockFrames, type RecordedRequest } from './mock-openai-server';
import { encodeMeta } from '../session/projection';
import { messageMetadata, readUserMessage, USER_META } from '../session/message-meta';
import { sessionTurns } from '../session-read';

function messages(request: RecordedRequest) {
  const body = request.body as {
    messages: { role: string; content: string | { type: string; text?: string }[] | null }[];
  };
  return body.messages.map((message) => ({
    role: message.role,
    text:
      typeof message.content === 'string'
        ? message.content
        : (message.content ?? []).map((part) => part.text ?? '').join('\n'),
  }));
}

it('同一个本地会话下一轮读取新增、修改、删除的 skills 与 AGENTS.md，保留历史', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dela-context-refresh-'));
  const skillDir = join(cwd, '.agents', 'skills', 'refresh-test');
  const agentsFile = join(cwd, 'AGENTS.md');
  const server = await MockOpenAiServer.start();
  const pi = await loadPi();
  const { session, refreshContext } = await openPiSession({
    cwd,
    inMemory: pi.SessionManager.inMemory(cwd),
    selection: {
      provider: {
        id: 'context-refresh',
        name: 'mock',
        baseUrl: server.baseUrl,
        apiKey: 'test-only',
        models: ['mock-model'],
        piProvider: null,
        enabled: true,
      },
      model: 'mock-model',
      effort: null,
    },
    appendSystemPrompt: [],
    customTools: [],
    shellPath: 'bash',
    skillPaths: [],
    globalSkillDirs: [],
    disabledSkills: new Set(),
    disabledTools: [],
  });
  const turn = async () => {
    server.enqueue(reply('已收到'));
    await refreshContext();
    const metadata = encodeMeta({ turnId: 'context-test', body: '继续处理' });
    await session.prompt(`${metadata}继续处理`);
    const answer = session.messages.findLast((message) => message.role === 'assistant');
    expect(answer?.stopReason, answer?.errorMessage).toBe('stop');
    expect(
      messages(server.requests.at(-1)!)
        .filter((m) => m.role === 'user')
        .at(-1)?.text,
    ).toBe('继续处理');
    const branch = session.sessionManager.getBranch();
    const user = branch.findLast(
      (entry) => entry.type === 'message' && entry.message.role === 'user',
    );
    expect(
      user?.type === 'message' && user.message.role === 'user' && user.message.content,
    ).toEqual([{ type: 'text', text: '继续处理' }]);
    expect(messageMetadata(branch).get(user!.id)).toMatchObject({
      type: 'custom',
      customType: USER_META,
      data: { turnId: 'context-test', body: '继续处理' },
    });
    return session.agent.state.systemPrompt;
  };
  try {
    await turn();
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(
      join(skillDir, 'SKILL.md'),
      '---\nname: refresh-test\ndescription: FIRST_SKILL\n---\n正文',
    );
    writeFileSync(agentsFile, 'FIRST_RULE');
    expect(await turn()).toContain('FIRST_SKILL');
    expect(session.agent.state.systemPrompt).toContain('FIRST_RULE');
    writeFileSync(
      join(skillDir, 'SKILL.md'),
      '---\nname: refresh-test\ndescription: SECOND_SKILL\n---\n新正文',
    );
    writeFileSync(agentsFile, 'SECOND_RULE');
    const changed = await turn();
    expect(changed).toContain('SECOND_SKILL');
    expect(changed).toContain('SECOND_RULE');
    expect(changed).not.toContain('FIRST_SKILL');
    expect(changed).not.toContain('FIRST_RULE');
    const request = messages(server.requests.at(-1)!)
      .map((message) => message.text)
      .join('\n');
    expect(request).toContain('SECOND_SKILL');
    expect(request).toContain('SECOND_RULE');
    expect(request).not.toContain('新正文');
    server.enqueue(toolCall('read_skills', { names: ['refresh-test', 'missing'] }));
    server.enqueue(reply('已加载'));
    await session.prompt('读取技能');
    const skill = messages(server.requests.at(-1)!).findLast((m) => m.role === 'tool')?.text;
    expect(skill).toContain('新正文');
    expect(skill).toContain('missing');
    expect(skill).toContain(skillDir);
    rmSync(skillDir, { recursive: true });
    rmSync(agentsFile);
    const removed = await turn();
    expect(removed).not.toContain('SECOND_SKILL');
    expect(removed).not.toContain('SECOND_RULE');
    expect(
      messages(server.requests.at(-1)!).filter((message) => message.role === 'user'),
    ).toHaveLength(5);
  } finally {
    session.dispose();
    await server.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);

it.each(['manual', 'threshold', 'split', 'legacy'] as const)(
  '%s 压缩使用提示卡，恢复与重载时注入前缀且不污染历史',
  async (mode) => {
    const cwd = mkdtempSync(join(tmpdir(), 'dela-prompt-cards-'));
    const server = await MockOpenAiServer.start();
    const pi = await loadPi();
    const history = pi.SessionManager.create(cwd, cwd);
    const input: OpenSessionInput = {
      cwd,
      inMemory: history,
      selection: {
        provider: {
          id: `prompt-cards-${mode}`,
          name: 'mock',
          baseUrl: server.baseUrl,
          apiKey: 'test-only',
          models: ['mock-model'],
          piProvider: null,
          enabled: true,
        },
        model: 'mock-model',
        effort: null,
      },
      appendSystemPrompt: ['项目附加规则：只处理 note.txt。'],
      customTools: [],
      shellPath: 'bash',
      skillPaths: [],
      noDefaultSkills: true,
      disabledSkills: new Set(),
      globalSkillDirs: [],
      disabledTools: [],
    };
    const meta = {
      turnId: 'UI_META_ONLY',
      body: '整理资料并生成 note.txt。',
      sources: [{ key: join(cwd, 'note.txt'), title: 'UI_SOURCE_TITLE' }],
      comments: [{ quote: '先前的回答', comment: '保留例题' }],
    };
    if (mode === 'legacy')
      history.appendMessage({
        role: 'user',
        content: `${encodeMeta({ ...meta, turnId: 'OLD_UI_META_ONLY', body: '历史问题' })}历史资料：保留原始公式。`,
        timestamp: 1,
      });
    let { session, refreshContext } = await openPiSession(input);
    session.settingsManager.applyOverrides({
      compaction: { enabled: mode === 'threshold', reserveTokens: 512, keepRecentTokens: 64 },
    });
    try {
      server.enqueue(reply('已读取资料，待整理。'));
      await refreshContext();
      await session.prompt(`${encodeMeta(meta)}Files (read to load):\n- note.txt\n${meta.body}`);
      const branch = history.getBranch();
      const user = branch.findLast(
        (entry) => entry.type === 'message' && entry.message.role === 'user',
      );
      if (user?.type !== 'message' || user.message.role !== 'user')
        throw new Error('Missing user message');
      expect(readUserMessage(user.message, messageMetadata(branch).get(user.id))).toEqual({
        meta,
        text: meta.body,
      });
      expect(sessionTurns(branch).at(-1)).toMatchObject({
        turnId: meta.turnId,
        user: meta.body,
        references: [meta.sources[0]!.key],
      });
      const initialSystem = messages(server.requests[0]!).find((m) => m.role === 'system')?.text;
      expect(initialSystem?.startsWith(systemPrompt.trim())).toBe(true);
      expect(initialSystem?.split(systemPrompt.trim())).toHaveLength(2);
      expect(initialSystem).toContain('<tools>');
      expect(initialSystem).toContain('<rules>');
      expect(initialSystem).toContain(input.appendSystemPrompt[0]);

      const answer = reply(
        mode === 'split' ? '保留这段较长的回复。'.repeat(100) : '已整理第一部分。',
      );
      if (mode === 'threshold')
        answer.frames.push(mockFrames.usageFrame(session.model!.contextWindow - 100, 10));
      server.enqueue(answer);
      if (mode === 'threshold')
        server.enqueue(reply('交接摘要：已整理第一部分，仍需完成 note.txt。'));
      await refreshContext();
      const nextText = '保留用户约束。'.repeat(100);
      await session.prompt(
        `${encodeMeta({ turnId: 'NEXT_UI_META_ONLY', body: nextText })}${nextText}`,
      );
      if (mode !== 'threshold') {
        server.enqueue(reply('交接摘要：已整理第一部分，仍需完成 note.txt。'));
        if (mode === 'split') server.enqueue(reply('当前轮交接：继续整理资料。'));
        await session.compact('保留 note.txt 的交付要求。');
      }

      const summaries = server.requests.slice(2);
      expect(summaries).toHaveLength(mode === 'split' ? 2 : 1);
      const sentText = server.requests
        .flatMap(messages)
        .map((message) => message.text)
        .join('\n');
      expect(sentText).not.toMatch(/dela-meta|UI_META_ONLY|UI_SOURCE_TITLE/);
      expect(
        summaries
          .flatMap(messages)
          .map((message) => message.text)
          .join('\n'),
      ).toContain('note.txt');
      if (mode === 'legacy') {
        expect(sentText).toContain('历史资料：保留原始公式。');
        expect(sessionTurns(history.getBranch())[0]).toMatchObject({
          user: '历史问题',
          turnId: 'OLD_UI_META_ONLY',
        });
      }
      for (const request of summaries) {
        const system = messages(request).filter((m) => m.role === 'system');
        expect(system.map((m) => m.text).join('\n')).toContain(compactionPrompt.trim());
        expect(system.map((m) => m.text).join('\n')).not.toContain(systemPrompt.trim());
      }
      if (mode !== 'threshold')
        expect(
          messages(summaries[0]!)
            .map((m) => m.text)
            .join('\n'),
        ).toContain('保留 note.txt 的交付要求。');
      const compacted = history.getBranch().findLast((entry) => entry.type === 'compaction');
      expect(compacted).toMatchObject({ fromHook: false });
      expect(compacted?.summary).toContain('交接摘要：');
      expect(compacted?.summary).not.toContain(summaryPrefix.trim());

      session.settingsManager.applyOverrides({ compaction: { enabled: false } });
      for (const reopen of [false, true]) {
        if (reopen) {
          session.dispose();
          ({ session, refreshContext } = await openPiSession({
            ...input,
            inMemory: undefined,
            file: history.getSessionFile(),
          }));
          session.settingsManager.applyOverrides({ compaction: { enabled: false } });
        }
        server.enqueue(reply('继续完成剩余内容。'));
        await refreshContext();
        await session.prompt('继续。');
        const sent = messages(server.requests.at(-1)!);
        const summary = sent.filter((m) => m.text.includes(summaryPrefix.trim()));
        expect(summary).toHaveLength(1);
        expect(summary[0]!.role).toBe('user');
        expect(summary[0]!.text).toContain(compacted!.summary);
        const system = sent
          .filter((m) => m.role === 'system')
          .map((m) => m.text)
          .join('\n');
        expect(system.startsWith(systemPrompt.trim())).toBe(true);
        expect(system).not.toContain(compactionPrompt.trim());
        expect(sent.map((message) => message.text).join('\n')).not.toMatch(
          /dela-meta|UI_META_ONLY|UI_SOURCE_TITLE/,
        );
        expect(
          sessionTurns(session.sessionManager.getBranch()).find(
            (turn) => turn.turnId === meta.turnId,
          ),
        ).toMatchObject({
          user: meta.body,
          references: [meta.sources[0]!.key],
        });
      }
      expect(readFileSync(history.getSessionFile()!, 'utf8')).not.toContain(
        JSON.stringify(summaryPrefix.trim()).slice(1, -1),
      );

      if (mode === 'manual') {
        session.settingsManager.applyOverrides({
          compaction: { reserveTokens: 512, keepRecentTokens: 64 },
        });
        server.enqueue(reply('已记录补充约束。'));
        await refreshContext();
        await session.prompt('继续整理，保留这些补充约束。'.repeat(100));
        const previousLeaf = session.sessionManager.getLeafId();
        server.enqueue({
          kind: 'sse',
          frames: [mockFrames.textDelta('不完整摘要'), mockFrames.finishFrame('length')],
        });
        await expect(session.compact()).rejects.toThrow('incomplete');
        expect(session.sessionManager.getLeafId()).toBe(previousLeaf);
        server.enqueue(reply('更新交接摘要：保留原目标和新增约束。'));
        await session.compact();
        const repeated = messages(server.requests.at(-1)!)
          .map((m) => m.text)
          .join('\n');
        expect(repeated).toContain(compacted!.summary);
        expect(repeated).toContain(compactionPrompt.trim());
        expect(repeated).not.toContain(summaryPrefix.trim());
        server.enqueue(reply('原任务仍可继续。'));
        await refreshContext();
        await session.prompt('继续原任务。');
        expect(messages(server.requests.at(-1)!).some((m) => m.text.includes('不完整摘要'))).toBe(
          false,
        );
        expect(
          messages(server.requests.at(-1)!).some((m) => m.text.includes(compactionPrompt.trim())),
        ).toBe(false);
      }
    } finally {
      session.dispose();
      await server.close();
      rmSync(cwd, { recursive: true, force: true });
    }
  },
  30_000,
);
