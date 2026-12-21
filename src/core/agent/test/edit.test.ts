import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { ToolTelemetry } from '../../harness/tool-telemetry';
import { provideTestHostPorts } from '../../test/host-mock';
import { reply } from '../../test/mock-model';
import { loadPi, openPiSession, rewindLastUser } from '../pi';
import { MockOpenAiServer, mockFrames } from './mock-openai-server';

it('edit 可连续编辑当前上下文中成功 read 或 write 过的文件', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dela-edit-'));
  const path = join(cwd, 'note.txt');
  writeFileSync(path, 'first\nsecond');
  const server = await MockOpenAiServer.start();
  const pi = await loadPi();
  const history = pi.SessionManager.inMemory(cwd);
  const calls: ToolTelemetry[] = [];
  provideTestHostPorts({ recordTool: (event) => calls.push(event) });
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
  const call = async (name: string, args: object) => {
    const id = randomUUID();
    server.enqueue({
      kind: 'sse',
      frames: [
        mockFrames.toolCallDelta({ index: 0, id, name, arguments: JSON.stringify(args) }),
        mockFrames.finishFrame('tool_calls'),
      ],
    });
    server.enqueue(reply('OK'));
    await refreshContext();
    await session.prompt(name);
    return session.messages.findLast((m) => m.role === 'toolResult' && m.toolCallId === id);
  };
  const edit = (oldText: string, newText: string, target = path) =>
    call('edit', { path: target, edits: [{ oldText, newText }] });
  const blocked = { isError: true, content: [{ type: 'text', text: "File hasn't been read yet" }] };
  try {
    const other = join(cwd, 'other.txt');
    expect(await call('write', { path: './other.txt', content: 'draft' })).toMatchObject({
      isError: false,
    });
    expect(await edit('draft', 'revised', other)).toMatchObject({ isError: false });
    expect(calls.at(-1)).toMatchObject({ toolName: 'edit', status: 'ok', permission: 'allowed' });
    expect(await edit('revised', 'final', other)).toMatchObject({ isError: false });
    expect(readFileSync(other, 'utf8')).toBe('final');

    expect(await call('write', { path: cwd, content: 'draft' })).toMatchObject({ isError: true });
    expect(await edit('draft', 'revised', cwd)).toMatchObject(blocked);
    await call('read', { path: 'other.txt' });
    expect(await call('read', { path, offset: 99 })).toMatchObject({ isError: true });
    expect(calls.at(-1)).toMatchObject({
      toolName: 'read',
      status: 'error',
      permission: 'unknown',
    });
    expect(await edit('first', 'edited')).toMatchObject(blocked);
    const denial = {
      toolName: 'edit',
      status: 'error',
      permission: 'denied',
      errorCode: 'EDIT_REQUIRES_READ',
    };
    expect(calls.at(-1)).toMatchObject(denial);
    const before = calls.length;
    const editInput = { path, edits: [{ oldText: 'first', newText: 'edited' }] };
    await call('run_code', {
      code: `return (await tools.edit(${JSON.stringify(editInput)})).isError`,
    });
    expect(calls.slice(before)).toMatchObject([
      { ...denial, parentToolCallId: calls.at(-1)?.toolCallId },
      { toolName: 'run_code', status: 'ok', permission: 'unknown' },
    ]);
    expect(JSON.stringify(calls)).not.toContain('note.txt');
    expect(readFileSync(path, 'utf8')).toBe('first\nsecond');

    await call('read', { path: './note.txt', limit: 1 });
    expect(await edit('first', 'edited')).toMatchObject({ isError: false });
    session.dispose();
    ({ session, refreshContext } = await open());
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
    provideTestHostPorts({});
    session.dispose();
    await server.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);
