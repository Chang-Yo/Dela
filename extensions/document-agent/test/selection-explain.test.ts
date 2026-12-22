import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configFilePath } from '@dela-agent/platform/config-files';
import { writeLlmProvider, type StoredLlmProvider } from '@dela-agent/harness/llm-config';
import { MockOpenAiServer, mockFrames } from '@dela-agent/harness/testing/server';
import { provideTestHostPorts } from '@dela-agent/harness/testing';
import { createSelectionHandlers } from '../main/selection';

const fetch = globalThis.fetch;
const configPath = configFilePath('config.json');
const context = {
  quote: 'Selected passage',
  before: 'Text before the selection',
  after: 'Text after the selection',
  truncated: false,
};
const selectionHandlers = createSelectionHandlers((path) => ({ path }));
const request = (requestId = crypto.randomUUID(), entryId?: string) => ({
  requestId,
  title: 'paper.pdf',
  context,
  ...(entryId ? { entryId } : {}),
});

let server: MockOpenAiServer;
let provider: StoredLlmProvider;
let db: Database.Database;
let projectDirectory: string;

beforeEach(async () => {
  server = await MockOpenAiServer.start();
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((url, options) => {
      const address = url instanceof Request ? url.url : url.toString();
      if (address.startsWith(`${server.baseUrl}/`)) return fetch(url, options);
      return Promise.reject(new Error('External network is disabled in this test'));
    }),
  );
  rmSync(configPath, { force: true });
  projectDirectory = mkdtempSync(join(tmpdir(), 'dela-explain-'));
  db = new Database(':memory:');
  db.exec(
    `CREATE TABLE sessions (
       id TEXT, project_id TEXT, provider_id TEXT, model TEXT, effort TEXT,
       message_count INTEGER, updated_at TEXT
     );
     CREATE TABLE workspace_entries (
       id TEXT, parent_id TEXT, name TEXT, kind TEXT, remote_id TEXT,
       updated_at TEXT, local_path TEXT
     )`,
  );
  provideTestHostPorts({ database: () => db });
  provider = {
    id: 'explain-test',
    name: 'Explain test',
    baseUrl: server.baseUrl,
    apiKey: 'test-only-key',
    models: ['test-model'],
    modelConfigs: {
      'test-model': {
        contextWindow: 8192,
        maxOutputTokens: 1024,
        effortLevels: ['none', 'low', 'high'],
        effort: 'high',
      },
    },
    piProvider: null,
    enabled: true,
  };
});

afterEach(async () => {
  await server.close();
  db.close();
  rmSync(projectDirectory, { recursive: true, force: true });
  vi.unstubAllGlobals();
  rmSync(configPath, { force: true });
});

describe('explainSelection', () => {
  it('streams an explanation with the default model and no tools', async () => {
    writeLlmProvider(provider);
    server.enqueue({
      kind: 'sse',
      frames: [
        mockFrames.reasoningDelta('Private reasoning'),
        mockFrames.textDelta('This passage means'),
        mockFrames.textDelta(' hello.'),
        mockFrames.finishFrame('stop'),
      ],
    });
    const broadcasts: string[] = [];
    provideTestHostPorts({
      database: () => db,
      broadcaster: {
        subscribe: vi.fn(),
        send: vi.fn((channel: string, payload: unknown) => {
          if (channel === 'document-agent:selectionExplanation')
            broadcasts.push((payload as { text: string }).text);
        }),
      },
    });

    const result = await selectionHandlers.explainSelection(request());

    expect(result).toEqual({ text: 'This passage means hello.', stopped: false });
    expect(broadcasts.at(-1)).toBe('This passage means hello.');
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toMatchObject({
      url: '/v1/chat/completions',
      authorization: 'Bearer test-only-key',
      body: {
        model: 'test-model',
        max_completion_tokens: 1024,
        reasoning_effort: 'high',
      },
    });
    const body = server.requests[0]!.body as {
      messages: Array<{ role: string; content: string }>;
      tools?: unknown;
    };
    expect(body.tools).toBeUndefined();
    expect(body.messages[0]).toMatchObject({ role: 'system' });
    expect(body.messages[0]!.content).toContain('Explain the selected passage in context.');
    expect(body.messages[0]!.content).toContain('Answer in Chinese by default.');
    expect(body.messages[1]!.content).toContain('Source: paper.pdf');
    expect(body.messages[1]!.content).toContain('Before: Text before the selection');
    expect(body.messages[1]!.content).toContain('Selection: Selected passage');
    expect(body.messages[1]!.content).toContain('After: Text after the selection');
  });

  it('prefers the model last used by the session of the entry’s project', async () => {
    writeLlmProvider(provider);
    writeLlmProvider({
      ...provider,
      id: 'project-provider',
      name: 'Project provider',
      models: ['project-model'],
      modelConfigs: { 'project-model': { contextWindow: 8192, maxOutputTokens: 2048 } },
    });
    const projectId = crypto.randomUUID();
    const file = join(projectDirectory, 'paper.pdf');
    writeFileSync(file, '%PDF-1.4');
    provideTestHostPorts({
      database: () => db,
      projects: {
        find: () => null,
        local: () => [{ id: projectId, name: 'Literature', path: projectDirectory }],
        remoteOf: () => null,
      },
    });
    db.prepare(
      `INSERT INTO sessions (project_id, provider_id, model, effort, message_count, updated_at)
       VALUES (?, 'project-provider', 'project-model', NULL, 4, ?)`,
    ).run(projectId, new Date().toISOString());
    server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('Project answer'), mockFrames.finishFrame('stop')],
    });

    const result = await selectionHandlers.explainSelection(request(crypto.randomUUID(), file));

    expect(result).toEqual({ text: 'Project answer', stopped: false });
    expect(server.requests[0]!.body).toMatchObject({ model: 'project-model' });
  });

  it('rejects before any network request when no provider is configured', async () => {
    await expect(selectionHandlers.explainSelection(request())).rejects.toThrow('模型服务不可用');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(server.requests).toEqual([]);
  });

  it('reports a provider error while publishing the final partial text', async () => {
    writeLlmProvider(provider);
    server.enqueue({
      kind: 'sse',
      frames: [
        mockFrames.textDelta('Partial'),
        mockFrames.textDelta(' answer'),
        mockFrames.finishFrame('content_filter'),
      ],
    });

    const send = vi.fn();
    provideTestHostPorts({ database: () => db, broadcaster: { subscribe: vi.fn(), send } });
    const input = request();
    await expect(selectionHandlers.explainSelection(input)).rejects.toThrow('content_filter');
    expect(send).toHaveBeenLastCalledWith('document-agent:selectionExplanation', {
      requestId: input.requestId,
      text: 'Partial answer',
    });
  });

  it('stops with the partial text when cancelled mid-stream', async () => {
    writeLlmProvider(provider);
    server.enqueue({
      kind: 'sse',
      frames: [
        mockFrames.textDelta('Partial answer'),
        { ...mockFrames.finishFrame('stop'), delayMs: 1000 },
      ],
    });
    let cancelled = false;
    provideTestHostPorts({
      database: () => db,
      broadcaster: {
        subscribe: vi.fn(),
        send: vi.fn((channel: string, payload: unknown) => {
          if (channel !== 'document-agent:selectionExplanation' || cancelled) return;
          cancelled = true;
          selectionHandlers.cancelExplanation((payload as { requestId: string }).requestId);
        }),
      },
    });

    const result = await selectionHandlers.explainSelection(request());

    expect(result).toEqual({ text: 'Partial answer', stopped: true });
  });
});
