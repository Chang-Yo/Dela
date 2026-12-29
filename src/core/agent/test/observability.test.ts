import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  isLogFile,
  protectSecret,
  startObservability,
  stopObservability,
  type LogRecord,
} from '../../observability';
import { reply } from '../../test/mock-model';
import { createSessionObserver } from '../observe';
import { loadPi, openPiSession } from '../pi';
import { MockOpenAiServer, mockFrames } from './mock-openai-server';

function readRecords(dir: string): LogRecord[] {
  return readdirSync(dir)
    .filter(isLogFile)
    .sort()
    .flatMap((name) =>
      readFileSync(join(dir, name), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as LogRecord),
    );
}

afterEach(() => {
  stopObservability();
});

it('records correlated LLM, tool, and nested run_code events without leaking secrets or prompts', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dela-agent-obs-'));
  const home = mkdtempSync(join(tmpdir(), 'dela-agent-obs-home-'));
  writeFileSync(join(cwd, 'sample.txt'), 'hello observability');
  const apiKey = 'sk-obs-secret-value-99887766';
  const promptText = 'TOP_SECRET_USER_PROMPT_SHOULD_NOT_APPEAR';
  protectSecret(apiKey);
  const runtime = startObservability({
    home,
    isPackaged: false,
    version: '3.7.2',
    env: {},
  });
  const server = await MockOpenAiServer.start();
  const pi = await loadPi();
  const history = pi.SessionManager.inMemory(cwd);
  const sessionId = 'sess-obs-1';
  const turnId = 'turn-obs-1';

  const { session, refreshContext } = await openPiSession({
    sessionId,
    getTurnId: () => turnId,
    cwd,
    inMemory: history,
    selection: {
      provider: {
        id: 'obs-test',
        name: 'mock',
        baseUrl: server.baseUrl,
        apiKey,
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
  const unsubscribe = session.subscribe(createSessionObserver(sessionId, () => turnId, 'main'));

  try {
    const toolCallId = randomUUID();
    server.enqueue({
      kind: 'sse',
      frames: [
        mockFrames.toolCallDelta({
          index: 0,
          id: toolCallId,
          name: 'run_code',
          arguments: JSON.stringify({
            code: 'return await tools.read({ path: "sample.txt" });',
          }),
        }),
        mockFrames.usageFrame(12, 8),
        mockFrames.finishFrame('tool_calls'),
      ],
    });
    server.enqueue(reply('Done'));
    await refreshContext();
    await session.prompt(promptText);
    await new Promise((resolve) => setTimeout(resolve, 20));
    unsubscribe();
    session.dispose();
    stopObservability();

    const rawFiles = readdirSync(runtime.directory)
      .filter(isLogFile)
      .map((name) => readFileSync(join(runtime.directory, name), 'utf8'))
      .join('\n');
    expect(rawFiles).not.toContain(apiKey);
    expect(rawFiles).not.toContain(promptText);

    const records = readRecords(runtime.directory);
    const reqEnds = records.filter((r) => r.area === 'agent.llm' && r.event === 'request.end');
    expect(reqEnds.length).toBeGreaterThanOrEqual(2);
    expect(reqEnds[0]).toMatchObject({
      sessionId,
      turnId,
      data: expect.objectContaining({
        httpStatus: 200,
        stopReason: 'toolUse',
      }),
    });
    expect(typeof reqEnds[0]!.durationMs).toBe('number');
    expect(records.some((r) => r.area === 'agent.llm' && r.event === 'first_token')).toBe(true);
    expect(records.some((r) => r.area === 'agent.llm' && r.event === 'message.end')).toBe(true);
    expect(
      records.some(
        (r) =>
          r.area === 'agent.tool' &&
          r.event === 'tool.end' &&
          r.toolCallId === toolCallId &&
          (r.data as { toolName?: string })?.toolName === 'run_code',
      ),
    ).toBe(true);
    expect(
      records.some(
        (r) =>
          r.area === 'agent.tool' &&
          r.event === 'tool.end' &&
          r.parentToolCallId === toolCallId &&
          (r.data as { toolName?: string })?.toolName === 'read',
      ),
    ).toBe(true);
  } finally {
    unsubscribe();
    session.dispose();
    await server.close();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
