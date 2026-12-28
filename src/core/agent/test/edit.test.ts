import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { reply } from '../../test/mock-model';
import { loadPi, openPiSession, rewindLastUser } from '../pi';
import { createReplyStream, projectMessages } from '../session/projection';
import { MockOpenAiServer, mockFrames } from './mock-openai-server';

it('edit 可连续编辑当前上下文中成功 read 或 write 过的文件', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dela-edit-'));
  const path = join(cwd, 'note.txt');
  writeFileSync(path, 'first\nsecond');
  const server = await MockOpenAiServer.start();
  const pi = await loadPi();
  const history = pi.SessionManager.inMemory(cwd);
  const open = () =>
    openPiSession({
      cwd,
      inMemory: history,
      selection: {
        provider: {
          id: 'edit-test',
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
      disabledSkills: new Set(),
      globalSkillDirs: [],
      disabledTools: [],
    });
  let { session, refreshContext } = await open();
  const run = async (code: string) => {
    const id = randomUUID();
    server.enqueue({
      kind: 'sse',
      frames: [
        mockFrames.toolCallDelta({
          index: 0,
          id,
          name: 'run_code',
          arguments: JSON.stringify({ code }),
        }),
        mockFrames.finishFrame('tool_calls'),
      ],
    });
    server.enqueue(reply('OK'));
    await refreshContext();
    await session.prompt('执行');
    return session.messages.findLast((m) => m.role === 'toolResult' && m.toolCallId === id);
  };
  const call = (name: string, args: object) =>
    run(`return await tools.${name}(${JSON.stringify(args)})`);
  const edit = (oldText: string, newText: string, target = path) =>
    call('edit', { path: target, edits: [{ oldText, newText }] });
  const blocked = {
    isError: true,
    nestedCalls: {
      calls: [
        {
          name: 'edit',
          status: 'error',
          error: expect.stringContaining("File hasn't been read yet"),
        },
      ],
    },
  };
  try {
    const other = join(cwd, 'other.txt');
    expect(await call('write', { path: './other.txt', content: 'draft' })).toMatchObject({
      isError: false,
    });
    expect(await edit('draft', 'revised', other)).toMatchObject({ isError: false });
    expect(await edit('revised', 'final', other)).toMatchObject({ isError: false });
    expect(readFileSync(other, 'utf8')).toBe('final');

    expect(await call('write', { path: cwd, content: 'draft' })).toMatchObject({ isError: true });
    expect(await edit('draft', 'revised', cwd)).toMatchObject(blocked);
    await call('read', { path: 'other.txt' });
    expect(await call('read', { path, offset: 99 })).toMatchObject({ isError: true });
    expect(await edit('first', 'edited')).toMatchObject(blocked);
    expect(readFileSync(path, 'utf8')).toBe('first\nsecond');

    const stream = createReplyStream(session, () => session.messages);
    const progress: string[][] = [];
    const unsubscribe = session.subscribe((event) => {
      stream.trackTool(event);
      if (event.type !== 'tool_execution_start' || !event.parentToolCallId) return;
      const part = stream.update(true)?.parts?.at(-1);
      if (part?.type === 'tools') progress.push(part.results.map((result) => result.name));
    });
    expect(
      await run(`
      await tools.read({ path: './note.txt', limit: 1 });
      await tools.edit({ path: 'note.txt', edits: [{oldText:'first',newText:'edited'}] });
    `),
    ).toMatchObject({
      isError: false,
      nestedCalls: {
        calls: [
          { name: 'read', status: 'ok' },
          { name: 'edit', status: 'ok' },
        ],
      },
    });
    unsubscribe();
    expect(progress).toEqual([['read'], ['read', 'edit']]);
    session.dispose();
    ({ session, refreshContext } = await open());
    const projected = projectMessages(session.messages).at(-1)!;
    expect(projected.parts?.find((part) => part.type === 'tools')).toMatchObject({
      results: [
        { name: 'read' },
        {
          name: 'edit',
          input: { path: 'note.txt' },
          output: { details: { stat: { added: 1, deleted: 1 } } },
        },
      ],
    });
    expect(projected.toolResults?.[0]?.name).toBe('run_code');
    expect(await edit('second', 'reopened')).toMatchObject(blocked);
    await call('read', { path });
    expect(await edit('second', 'reopened')).toMatchObject({ isError: false });
    server.enqueue(reply('OK'));
    await refreshContext();
    await session.prompt('keep this turn '.repeat(100));
    session.settingsManager.applyOverrides({ compaction: { keepRecentTokens: 64 } });
    server.enqueue(reply('summary mentioning note.txt'));
    await session.compact();
    expect(await edit('edited', 'again')).toMatchObject(blocked);
    expect(readFileSync(path, 'utf8')).toBe('edited\nreopened');
    await call('read', { path });
    const beforeLastQuestion = history.getLeafId();
    expect(await edit('edited', 'again')).toMatchObject({ isError: false });
    expect(readFileSync(path, 'utf8')).toBe('again\nreopened');

    await rewindLastUser(session);
    expect(history.getLeafId()).toBe(beforeLastQuestion);
    expect(await edit('again', 'rewritten')).toMatchObject(blocked);
  } finally {
    session.dispose();
    await server.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);
