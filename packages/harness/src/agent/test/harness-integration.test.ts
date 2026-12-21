import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
  getCurrentSystemMessage,
  getSystemMessageText,
  type Api,
  type Message,
  type Model,
} from '@earendil-works/pi-ai';
import { getBuiltinModel } from '@earendil-works/pi-ai/providers/all';
import type { AgentSession, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import * as mcp from '../../capabilities/mcp';
import {
  listSkills,
  registerAppSkill,
  setGlobalSkillEnabled,
  setSkillEnabled,
} from '../../capabilities/skills';
import * as capabilities from '../../capabilities/tools';
import { coreSchema } from '../../data/schema';
import { sessionArtifactsDir } from '../../harness';
import * as outputs from '../../harness/compaction/output-externalizer';
import { BackgroundCompactor } from '../../harness/compaction/background-compactor';
import {
  computeCompactionBudgets,
  estimatePayloadTokens,
  loadWireEstimator,
} from '../../harness/compaction/budget';
import { estimateTextTokens } from '../../harness/token-estimate';
import { provideTestHostPorts } from '../../test/host-mock';
import { askInput, reply, startMockModel, stopMockModel } from '../../test/mock-model';
import * as environment from '../environment';
import { stageChatMedia } from '../media';
import { loadPi, openPiSession, rewindLastUser } from '../pi';
import { deleteSession, forkSession } from '../session/commands';
import { textOf } from '../session/message-meta';
import { sessionTools } from '../session-read';
import { askSidechat, keepSidechat, openSidechat, shutdownSidechats } from '../sidechat';
import { askSession, ensureLive, invalidateEmptySessions, shutdownSessions } from '../session/run';
import { insertSession, preloadPi, row } from '../session/store';
import { mockFrames } from './mock-openai-server';

let root: string;
let model: Awaited<ReturnType<typeof startMockModel>>;
vi.mock('../providers', () => ({
  llmProviders: () => [model.provider],
  usableLlmProviders: () => [model.provider],
}));

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'dela-harness-'));
  model = await startMockModel();
  for (const sql of coreSchema.tables) model.db.exec(sql);
  provideTestHostPorts({
    database: () => model.db,
    paths: { home: () => root, userData: () => root, storage: () => root },
  });
  await preloadPi();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await shutdownSidechats();
  await shutdownSessions(1000);
  for (const server of mcp.listMcpServers()) await mcp.removeMcpServer(server.id);
  await stopMockModel(model, root);
});

async function connect(name: string, extra = 0) {
  const servers = await mcp.addMcpServer({
    name,
    transport: 'stdio',
    command: process.execPath,
    args: [fileURLToPath(new URL('../../capabilities/test/echo-server.ts', import.meta.url))],
    env: { DELA_TEST_TOOL_COUNT: String(extra) },
  });
  expect(servers.find((server) => server.name === name)).toMatchObject({
    status: 'connected',
    toolCount: 3 + extra,
  });
}

function enqueueCalls(name: string, calls: { id?: string; args: object | string }[]) {
  model.server.enqueue({
    kind: 'sse',
    frames: [
      ...calls.map(({ id, args }, index) =>
        mockFrames.toolCallDelta({
          index,
          id,
          name,
          arguments: typeof args === 'string' ? args : JSON.stringify(args),
        }),
      ),
      mockFrames.finishFrame('tool_calls'),
    ],
  });
}

function enqueueCall(name: string, args: object, id = name) {
  enqueueCalls(name, [{ id, args }]);
}

function request(index: number) {
  return model.server.requests.at(index)!.body as {
    max_completion_tokens?: number;
    max_tokens?: number;
    max_output_tokens?: number;
    generationConfig?: { maxOutputTokens: number };
    tools: { function: { name: string } }[];
    messages: { role: string; content: string | { type: string; text?: string }[] | null }[];
  };
}

function followUpTokens(answer: string) {
  const previous = request(-1);
  return estimatePayloadTokens({
    ...previous,
    messages: [
      ...previous.messages,
      { role: 'assistant', content: answer },
      { role: 'user', content: [fauxText('')] },
    ],
  });
}

async function readSession(sessionId: string, options: object) {
  const read = sessionTools(null, sessionId).find((tool) => tool.name === 'session_read')!;
  const result = await read.execute('read', options, undefined, undefined, undefined as never);
  return JSON.parse(textOf(result.content));
}

function textContent(message: ReturnType<typeof request>['messages'][number]) {
  return typeof message.content === 'string'
    ? message.content
    : (message.content?.map((block) => block.text).join('') ?? '');
}

function recoveryHint(text: string) {
  return JSON.parse(/session_read \((.+)\)\./.exec(text)![1]!) as {
    sessionId: string;
    toolCallId: string;
    offset: number;
    limit: number;
  };
}

function writeSkill(directory: string, name: string, body: string) {
  const path = join(directory, name, 'SKILL.md');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `---\nname: ${name}\ndescription: use ${name}\n---\n${body}`);
  return path;
}

it('通用会话不预载应用。按需搜索可读技能和调用工具，停用后新搜索立即生效', async () => {
  const id = insertSession(null);
  const stop = new AbortController();
  const file = writeSkill(join(root, 'apps'), 'lecture', 'ON_DEMAND_GUIDE');
  registerAppSkill(dirname(file), stop.signal, { id: 'sample.lecture', label: 'Lecture' });
  const launch = vi.fn();
  const remove = mcp.registerAppMcp({
    name: 'lecture',
    app: 'sample.lecture',
    version: '1.0.0',
    open(sdk) {
      launch();
      return new sdk.StdioTransport({
        command: process.execPath,
        args: [fileURLToPath(new URL('../../capabilities/test/echo-server.ts', import.meta.url))],
      });
    },
  });
  try {
    enqueueCall('run_code', { code: 'return 1 + 1;' }, 'math');
    model.server.enqueue(reply('two'));
    await askSession(id, askInput('calculate 1 + 1'));
    expect(JSON.stringify(model.server.requests)).not.toMatch(/lecture|ON_DEMAND_GUIDE/);
    expect(launch).not.toHaveBeenCalled();
    const target = 'mcp__lecture__echo';
    enqueueCall('tool_search', { query: 'lecture' });
    enqueueCall('skill', { name: 'lecture' });
    enqueueCall('run_code', {
      code: `return (await tools.${target}({message:"requested"})).output;`,
    });
    model.server.enqueue(reply('ok'));
    await askSession(id, askInput('use the installed app'));
    const results = JSON.parse(textContent(request(-3).messages.at(-1)!));
    expect(results.skills).toEqual([{ name: 'lecture', description: 'use lecture' }]);
    expect(results.hits).toContainEqual(expect.objectContaining({ name: target }));
    expect(textContent(request(-2).messages.at(-1)!)).toContain('ON_DEMAND_GUIDE');
    expect(textContent(request(-1).messages.at(-1)!)).toContain('requested');
    expect(launch).toHaveBeenCalledTimes(1);
    stop.abort();
    remove();
    enqueueCall('tool_search', { query: 'lecture' }, 'after-stop');
    model.server.enqueue(reply('disabled'));
    await askSession(id, askInput('check again'));
    expect(textContent(request(-1).messages.at(-1)!)).not.toContain('lecture');
    for (const req of model.server.requests) {
      const body = req.body as ReturnType<typeof request>;
      expect(JSON.stringify([body.messages[0], body.tools])).not.toMatch(/lecture|ON_DEMAND_GUIDE/);
    }
    const userMessages = request(-1)
      .messages.filter((message) => message.role === 'user')
      .map(textContent);
    expect(userMessages).toEqual(['calculate 1 + 1', 'use the installed app', 'check again']);
  } finally {
    stop.abort();
    remove();
  }
});

it('工具与规则按窗口冻结，变更只跟随原提问，后续工具步骤和下一轮逐字保留前缀', async () => {
  await connect('library', 67);
  const id = insertSession(null);
  const cwd = row(id).cwd!;
  const skills = join(cwd, '.agents', 'skills');
  writeSkill(skills, 'original', 'before');
  writeFileSync(join(cwd, 'AGENTS.md'), 'ORIGINAL_RULE');
  model.server.enqueue(reply('first-answer'));
  await askSession(id, askInput('one'));
  const first = request(0);
  expect(first.messages[0]?.role).toBe('system');
  const system = textContent(first.messages[0]!);
  expect(system).toContain('ORIGINAL_RULE');
  expect(system.match(/<available_skills>\n/g)).toHaveLength(1);
  expect(system).toContain('use original');
  const entry = await ensureLive(id);
  writeSkill(skills, 'original', 'after');
  writeSkill(skills, 'new-skill', 'recent');
  writeFileSync(join(cwd, 'AGENTS.md'), 'NEW_RULE');
  await connect('late');
  invalidateEmptySessions();
  expect(await ensureLive(id)).toBe(entry);
  enqueueCall('tool_search', { query: 'mcp__late__echo' });
  model.server.enqueue(reply('second-answer'));
  const chat = await askSession(id, askInput('two'));
  const second = request(1);
  expect(JSON.stringify(second.tools)).toBe(JSON.stringify(first.tools));
  expect(JSON.stringify(second.messages[0])).toBe(JSON.stringify(first.messages[0]));
  const notice = textContent(second.messages.at(-1)!);
  expect(notice).toContain('two');
  expect(notice).toContain('<skill-availability-update>');
  expect(notice).toContain('new-skill');
  expect(notice).not.toContain('original');
  expect(notice).toContain('<tool-availability-update>');
  expect(notice).toContain('mcp__late__echo');
  const step = request(2);
  expect(JSON.stringify(step.messages.slice(0, second.messages.length))).toBe(
    JSON.stringify(second.messages),
  );
  expect(JSON.parse(textContent(step.messages.at(-1)!)).hits[0].name).toBe('mcp__late__echo');
  expect(chat.messages.filter((m) => m.role === 'user').map((m) => m.content)).toEqual([
    'one',
    'two',
  ]);
  const users = entry.session.sessionManager
    .getBranch()
    .filter((e) => e.type === 'message' && e.message.role === 'user');
  expect(JSON.stringify(users)).not.toContain('<system-reminder>');
  model.server.enqueue(reply('third-answer'));
  await askSession(id, askInput('three'));
  const third = request(-1);
  expect(JSON.stringify(third.tools)).toBe(JSON.stringify(first.tools));
  expect(JSON.stringify(third.messages.slice(0, -2))).toBe(JSON.stringify(step.messages));
  expect(third.messages.slice(-2).map(textContent)).toEqual(['second-answer', 'three']);
}, 30_000);

it('Pi 自动重试 503 时保留工具变更，成功后把通知留在原来的提问上', async () => {
  await connect('first');
  const id = insertSession(null);
  const { session } = await ensureLive(id);
  session.settingsManager.applyOverrides({
    retry: { enabled: true, baseDelayMs: 1, maxRetries: 1, provider: { maxRetries: 0 } },
  });
  const retries = vi.fn();
  session.subscribe((event) => {
    if (event.type === 'auto_retry_start') retries();
  });
  model.server.enqueue(reply('ready'));
  await askSession(id, askInput('one'));
  await connect('late');
  model.server.enqueue({
    kind: 'status',
    status: 503,
    json: { error: { message: 'Service unavailable' } },
  });
  model.server.enqueue(reply('success'));
  await askSession(id, askInput('two'));
  expect(retries).toHaveBeenCalledOnce();
  const retry = request(2);
  expect(textContent(retry.messages.at(-1)!)).toContain('<tool-availability-update>');
  expect(retry.messages).toEqual(request(1).messages);
  model.server.enqueue(reply('next'));
  await askSession(id, askInput('three'));
  expect(request(3).messages.slice(0, -2)).toEqual(retry.messages);
  expect(textContent(request(3).messages.at(-1)!)).toBe('three');
}, 30_000);

it('工具循环中压缩后第一次续写已经使用新窗口的目录、技能和规则', async () => {
  await connect('catalog', 65);
  const id = insertSession(null);
  const { session, cwd } = await ensureLive(id);
  session.settingsManager.applyOverrides({
    compaction: { enabled: true, reserveTokens: 512, keepRecentTokens: 64 },
  });
  writeFileSync(join(cwd, 'AGENTS.md'), 'before-compaction');
  model.server.enqueue(reply('ready'));
  await askSession(id, askInput('old question '.repeat(200)));
  writeFileSync(join(cwd, 'AGENTS.md'), 'after-compaction');
  writeSkill(join(cwd, '.agents', 'skills'), 'new-skill', 'body');
  model.server.enqueue({
    kind: 'sse',
    frames: [
      mockFrames.toolCallDelta({
        index: 0,
        id: 'search',
        name: 'tool_search',
        arguments: JSON.stringify({ query: 'mcp__catalog__echo' }),
      }),
      mockFrames.finishFrame('tool_calls'),
      mockFrames.usageFrame(session.model!.contextWindow - 100, 10),
    ],
  });
  model.server.enqueue(reply('compacted-history'));
  model.server.enqueue(reply('resumed'));
  await askSession(id, askInput('continue'));
  const continuation = request(3);
  expect(textContent(request(1).messages[0]!)).toContain('before-compaction');
  expect(textContent(continuation.messages[0]!)).toContain('after-compaction');
  expect(textContent(continuation.messages[0]!)).toContain('use new-skill');
  const contents = continuation.messages
    .filter((message) => message.role === 'user')
    .map(textContent);
  expect(contents.find((text) => text.includes('<summary>'))).toContain('compacted-history');
  expect(contents.filter((text) => text.includes('<deferred-tool-catalog>'))).toHaveLength(1);
  model.server.enqueue(reply('next'));
  await askSession(id, askInput('next'));
  expect(request(-1).tools).toEqual(continuation.tools);
  expect(request(-1).messages.slice(0, -2)).toEqual(continuation.messages);
}, 30_000);

it('首个 MCP 服务在对话中接入，切换编排后仍能调用，脚本大结果只保存在所属会话内', async () => {
  const id = insertSession(null);
  const empty = await ensureLive(id);
  invalidateEmptySessions();
  expect(await ensureLive(id)).not.toBe(empty);
  model.server.enqueue(reply('ready'));
  await askSession(id, askInput('ready'));
  await connect('first');
  const target = 'mcp__first__echo';
  enqueueCall(target, { message: 'first-call' });
  model.server.enqueue(reply('done'));
  const chat = await askSession(id, askInput('connect'));
  expect(chat.messages.at(-1)?.toolResults?.[0]?.output?.text).toContain('first-call');
  const names = () => request(-1).tools.map((tool) => tool.function.name);
  expect(names()).toContain('tool_search');
  capabilities.setBuiltinCapabilities(['run_code'], false);
  model.server.enqueue(reply('off'));
  await askSession(id, askInput('off'));
  expect(names()).not.toContain('run_code');
  expect(names()).toContain('mcp_invoke');
  capabilities.setBuiltinCapabilities(['run_code'], true);
  enqueueCall('run_code', { code: 'return "x".repeat(70000)' });
  model.server.enqueue(reply('on'));
  await askSession(id, askInput('on'));
  expect(names()).toContain('run_code');
  const dir = sessionArtifactsDir(id);
  const saved = readdirSync(dir).find((name) => name.endsWith('.txt'));
  expect(readFileSync(join(dir, saved!), 'utf8')).toBe('x'.repeat(70000));
  await deleteSession(insertSession(null));
  expect(existsSync(dir)).toBe(true);
  await deleteSession(id);
  expect(existsSync(dir)).toBe(false);
}, 30_000);

it('分支和保留的旁问独立持有大输出，删除源会话后仍可验证原文', async () => {
  const parent = insertSession(null);
  enqueueCall('run_code', { code: 'return "A".repeat(70000)' }, 'large');
  model.server.enqueue(reply('parent'));
  const chat = await askSession(parent, askInput('generate'));
  const firstFiles = readdirSync(sessionArtifactsDir(parent));
  const side = `sidechat-${parent}`;
  await openSidechat(parent);
  enqueueCall('run_code', { code: 'return "C".repeat(70000)' }, 'large');
  model.server.enqueue(reply('later'));
  await askSession(parent, askInput('later'));
  expect(readdirSync(sessionArtifactsDir(parent))).toHaveLength(4);
  const { matches } = await readSession(parent, { query: 'run_code' });
  expect(matches).toHaveLength(2);
  for (const [index, letter] of ['C', 'A'].entries()) {
    const { toolCallId } = matches[index].toolMatches[0];
    expect(toolCallId).toMatch(/^large#[a-f0-9]{16}$/);
    expect(await readSession(parent, { toolCallId, limit: 3 })).toMatchObject({
      verified: true,
      text: letter.repeat(3),
    });
  }
  const fork = await forkSession(parent, chat.messages.at(-1)!.entryId!);
  expect(readdirSync(sessionArtifactsDir(fork.sessionId!))).toEqual(firstFiles);
  enqueueCall('run_code', { code: 'return "B".repeat(70000)' }, 'child');
  enqueueCall('session_read', { sessionId: side, toolCallId: 'child', limit: 3 });
  enqueueCall('session_read', { sessionId: parent, toolCallId: 'large', limit: 3 }, 'parent-read');
  model.server.enqueue(reply('side'));
  await askSidechat(parent, askInput('more'));
  expect(JSON.parse(textContent(request(-2).messages.at(-1)!))).toMatchObject({
    verified: true,
    text: 'BBB',
  });
  expect(JSON.parse(textContent(request(-1).messages.at(-1)!))).toMatchObject({
    verified: true,
    text: 'CCC',
  });
  expect((await readSession(parent, { toolCallId: 'child' })).found).toBe(false);
  const sideFiles = readdirSync(sessionArtifactsDir(side));
  const kept = await keepSidechat(parent);
  expect(readdirSync(sessionArtifactsDir(kept.sessionId!))).toEqual(sideFiles);
  expect(existsSync(sessionArtifactsDir(side))).toBe(false);
  await deleteSession(parent);
  for (const id of [fork.sessionId!, kept.sessionId!]) {
    const first = await readSession(id, { toolCallId: 'large', limit: 64000 });
    const last = await readSession(id, { toolCallId: 'large', offset: first.nextOffset });
    expect(first.verified && last.verified).toBe(true);
    expect(first.text + last.text).toBe('A'.repeat(70000));
    model.server.enqueue(reply('continued'));
    await askSession(id, askInput('resume'));
    const previews = request(-1)
      .messages.filter((message) => message.role === 'tool')
      .map(textContent)
      .filter((text) => text.includes('Recover exact slices'));
    expect(previews).toHaveLength(id === kept.sessionId ? 2 : 1);
    for (const text of previews) {
      expect(text).toContain(`"sessionId": "${id}"`);
      expect(text).toContain(sessionArtifactsDir(id));
    }
  }
  expect(await readSession(kept.sessionId!, { toolCallId: 'child', offset: 69997 })).toMatchObject({
    verified: true,
    text: 'BBB',
  });
}, 30_000);

it('克隆或登记失败时清理分支文件与输出目录，旁问可重新保留', async () => {
  const parent = insertSession(null);
  enqueueCall('run_code', { code: 'return "A".repeat(70000)' });
  model.server.enqueue(reply('parent'));
  const chat = await askSession(parent, askInput('generate'));
  const entryId = chat.messages.at(-1)!.entryId!;
  await openSidechat(parent);
  model.server.enqueue(reply('side'));
  await askSidechat(parent, askInput('more'));
  const files = () => ({
    sessions: readdirSync(dirname(row(parent).file)),
    artifacts: readdirSync(dirname(dirname(sessionArtifactsDir(parent)))),
    rows: model.db.prepare('SELECT id FROM sessions').all(),
  });
  const before = files();
  const clone = outputs.cloneSessionArtifacts;
  const fail = vi.spyOn(outputs, 'cloneSessionArtifacts').mockImplementation((...args) => {
    clone(...args);
    expect(existsSync(sessionArtifactsDir(args[1]))).toBe(true);
    expect(model.db.prepare('SELECT id FROM sessions WHERE id=?').get(args[1])).toBeUndefined();
    throw new Error('copy failed');
  });
  await expect(forkSession(parent, entryId)).rejects.toThrow('copy failed');
  expect(files()).toEqual(before);
  await expect(keepSidechat(parent)).rejects.toThrow('copy failed');
  expect(files()).toEqual(before);
  fail.mockRestore();
  model.db.exec(
    "CREATE TEMP TRIGGER reject_session BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'insert failed'); END",
  );
  await expect(forkSession(parent, entryId)).rejects.toThrow('insert failed');
  expect(files()).toEqual(before);
  await expect(keepSidechat(parent)).rejects.toThrow('insert failed');
  expect(files()).toEqual(before);
  model.db.exec('DROP TRIGGER reject_session');
  const kept = await keepSidechat(parent);
  expect(await readSession(kept.sessionId!, { toolCallId: 'run_code', limit: 3 })).toMatchObject({
    verified: true,
    text: 'AAA',
  });
}, 30_000);

it('撤回后不读取旧分支文件，同一调用编号只查当前结果', async () => {
  const id = insertSession(null);
  const { session } = await ensureLive(id);
  model.server.enqueue(reply('base'));
  await askSession(id, askInput('base'));
  const generate = async (marker: string) => {
    enqueueCall(
      'run_code',
      { code: `return "x".repeat(35000) + "${marker}" + "x".repeat(35000)` },
      'same',
    );
    model.server.enqueue(reply('ok'));
    await askSession(id, askInput('generate'));
  };
  await generate('abandoned');
  const abandoned = recoveryHint(textContent(request(-1).messages.at(-1)!));
  await rewindLastUser(session);
  expect(await readSession(id, { toolCallId: 'same' })).toMatchObject({ found: false });
  await generate('current');
  expect(await readSession(id, abandoned)).toMatchObject({ found: false });
  expect(await readSession(id, { toolCallId: 'same', offset: 35000, limit: 7 })).toMatchObject({
    verified: true,
    text: 'current',
  });
  expect((await readSession(id, { query: 'abandoned' })).matches).toEqual([]);
  const chunk = readdirSync(sessionArtifactsDir(id)).find(
    (file) =>
      file.endsWith('.jsonl') &&
      readFileSync(join(sessionArtifactsDir(id), file), 'utf8').includes('current'),
  )!;
  writeFileSync(join(sessionArtifactsDir(id), chunk), 'corrupt');
  const preview = textContent(request(-1).messages.at(-1)!);
  expect(await readSession(id, { toolCallId: 'same', limit: 40 })).toMatchObject({
    found: true,
    externalized: true,
    verified: false,
    complete: false,
    text: preview.slice(0, 40),
    totalChars: Array.from(preview).length,
  });
}, 30_000);

it('远端脚本只提示按会话读取，跨页返回保存的原文', async () => {
  const env = environment.agentEnvironment();
  vi.spyOn(environment, 'agentEnvironment').mockReturnValue({
    sessionOptions: async (...args) => ({
      ...(await env.sessionOptions(...args)),
      loadRemoteContext: async () => ({ agentsFiles: [], skills: [] }),
    }),
  });
  const id = insertSession(null);
  enqueueCall('run_code', { code: 'return "r".repeat(70000)' }, 'remote');
  enqueueCall('session_read', { sessionId: id, toolCallId: 'remote', offset: 69997 });
  model.server.enqueue(reply('done'));
  await askSession(id, askInput('remote'));
  const preview = textContent(request(-2).messages.at(-1)!);
  expect(preview).toContain('session_read');
  expect(preview).not.toContain('Raw file:');
  expect(JSON.parse(textContent(request(-1).messages.at(-1)!))).toMatchObject({
    verified: true,
    text: 'rrr',
    totalChars: 70000,
  });
}, 30_000);

it('8K 窗口带 30 KB PNG 仍能直接返回短结果并按编号读取', async () => {
  model.provider.modelConfigs = {
    'mock-model': { contextWindow: 8192, maxOutputTokens: 2048, vision: true },
  };
  const png = readFileSync('assets/credits/aletheiar/avatar.png');
  const { id, name } = stageChatMedia('image.png', png);
  const sessionId = insertSession(null);
  enqueueCall('run_code', { code: 'return "ok"' }, 'short');
  enqueueCall('session_read', { sessionId, toolCallId: 'short' });
  model.server.enqueue(reply('done'));
  await askSession(sessionId, { ...askInput('image'), images: [{ id, name }] });
  expect(JSON.stringify(request(0))).toContain(png.toString('base64'));
  expect(textContent(request(1).messages.at(-1)!)).toBe('ok');
  expect(JSON.parse(textContent(request(2).messages.at(-1)!))).toMatchObject({
    text: 'ok',
    externalized: false,
    nextOffset: null,
  });
  expect(estimatePayloadTokens(request(2))).toBeLessThanOrEqual(
    computeCompactionBudgets(8192, 2048).hardLine,
  );
});

it('8K 窗口连续四轮读文件保留首轮预览，超限时只缩短请求中的副本', async () => {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
  const { hardLine } = computeCompactionBudgets(8192, 2048);
  const id = insertSession(null);
  const { session, cwd } = await ensureLive(id);
  const text = 'data '.repeat(200);
  writeFileSync(join(cwd, 'sample.txt'), text);
  const toolCallId = 'call_run_code_123456789012345';
  enqueueCall(
    'run_code',
    { code: 'await tools.read({path: "sample.txt"}); return "查".repeat(70000)' },
    toolCallId,
  );
  model.server.enqueue(reply('generated'));
  await session.prompt('generate');
  const first = request(1);
  const preview = textContent(first.messages.at(-1)!);
  expect(preview.length).toBeGreaterThanOrEqual(400);
  expect(preview).toContain('session_read');
  for (let turn = 1; turn <= 4; turn++) {
    enqueueCall('read', { path: 'sample.txt' }, 'read-' + turn);
    model.server.enqueue(reply('done'));
    await session.prompt('read ' + turn);
    expect(textContent(request(-1).messages.at(-1)!)).toBe(text);
  }
  expect(model.server.requests).toHaveLength(10);
  for (let i = 2; i < model.server.requests.length; i++) {
    const current = request(i);
    expect(estimatePayloadTokens(current)).toBeLessThanOrEqual(hardLine);
    expect(current.tools).toEqual(first.tools);
    expect(JSON.stringify(current.messages.slice(0, first.messages.length))).toBe(
      JSON.stringify(first.messages),
    );
  }
  model.server.enqueue(reply('done'));
  await session.prompt('查'.repeat(hardLine - estimatePayloadTokens(request(-1)) + 40));
  const next = request(-1);
  const stub = textContent(next.messages.find((message) => message.role === 'tool')!);
  expect(estimatePayloadTokens(next)).toBeLessThanOrEqual(hardLine);
  expect(stub.length).toBeLessThan(preview.length);
  expect(stub).toContain(toolCallId);
  const saved = session.sessionManager
    .getBranch()
    .find((entry) => entry.type === 'message' && entry.message.role === 'toolResult');
  expect(saved).toMatchObject({ message: { content: [{ type: 'text', text: preview }] } });
});

it.each([false, true])(
  '8K 窗口下新问题和普通历史合计超限时先压缩再发送，保留短尾轮 %s',
  async (tail) => {
    model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
    const sessionId = insertSession(null);
    const { session } = await ensureLive(sessionId);
    const answer = '答'.repeat(1300);
    model.server.enqueue(reply(answer));
    await session.prompt('early question');
    if (tail) {
      model.server.enqueue(reply('recent answer'));
      await session.prompt('recent question');
    }
    const incoming = '查'.repeat(
      5936 - estimatePayloadTokens(request(-1)) - (tail ? 0 : answer.length),
    );
    const previous = model.server.requests.length;
    model.server.enqueue(reply('checkpoint for early history'));
    model.server.enqueue(reply('final answer'));
    await session.prompt(incoming);
    expect(model.server.requests).toHaveLength(previous + 2);
    const summaryRequest = request(previous);
    expect(JSON.stringify(summaryRequest)).toContain('early question');
    expect(JSON.stringify(summaryRequest)).not.toContain(incoming);
    const sent = request(-1);
    expect(estimatePayloadTokens(sent)).toBeLessThanOrEqual(5836);
    expect(JSON.stringify(sent)).toContain('checkpoint for early history');
    expect(JSON.stringify(sent)).not.toContain(answer);
    expect(textContent(sent.messages.at(-1)!)).toBe(incoming);
    if (tail) expect(textContent(sent.messages.at(-2)!)).toBe('recent answer');
    expect(
      session.sessionManager.getBranch().find((entry) => entry.type === 'compaction'),
    ).toMatchObject({
      details: { harnessCheckpoint: true, preTurnOverflow: true },
      fromHook: true,
    });
    expect(
      (await readSession(sessionId, { query: answer.slice(0, 20) })).matches[0].matchedIn,
    ).toContain('reply');
  },
);

it.each([5836, 5936, '新问题 1820 字'])(
  '8K 窗口下长中文提问在 %s 时只压缩超限历史，附录也计入预算',
  async (size) => {
    model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
    const { session } = await ensureLive(insertSession(null));
    const question = '问'.repeat(1000);
    const answer = '答'.repeat(100);
    model.server.enqueue(reply(answer));
    await session.prompt(question);
    const incoming = '查'.repeat(typeof size === 'number' ? size - followUpTokens(answer) : 1820);
    if (size !== 5836) model.server.enqueue(reply('进展'.repeat(40)));
    model.server.enqueue(reply('done'));
    await session.prompt(incoming);
    const sent = request(-1);
    expect(textContent(sent.messages.at(-1)!)).toBe(incoming);
    if (size === 5836) {
      expect(model.server.requests).toHaveLength(2);
      expect(estimatePayloadTokens(sent)).toBe(5836);
      expect(sent.messages.map(textContent)).toContain(question);
      expect(session.sessionManager.getBranch().some((entry) => entry.type === 'compaction')).toBe(
        false,
      );
    } else {
      expect(model.server.requests).toHaveLength(3);
      expect(estimatePayloadTokens(sent)).toBeLessThanOrEqual(5836);
      expect(sent.messages.map(textContent).join('')).toMatch(/进展.*问+…/s);
      expect(JSON.stringify(sent)).not.toContain(question);
    }
  },
);

it('摘要超出剩余空间时扩大覆盖范围并收紧正文，历史仍可按会话查询', async () => {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
  const sessionId = insertSession(null);
  const { session } = await ensureLive(sessionId);
  model.server.enqueue(reply('答'.repeat(100)));
  await session.prompt('问'.repeat(1000));
  model.server.enqueue(reply('最后的回复'));
  await session.prompt('最近的问题');
  const incoming = '查'.repeat(6100 - followUpTokens('最后的回复'));
  const summary = '进展'.repeat(700);
  model.server.enqueue(reply(summary));
  model.server.enqueue(reply(summary));
  model.server.enqueue(reply('done'));
  await session.prompt(incoming);
  expect(model.server.requests).toHaveLength(5);
  expect(JSON.stringify(request(2))).not.toContain('最近的问题');
  expect(JSON.stringify(request(3))).toContain('最后的回复');
  const sent = request(-1);
  expect(estimatePayloadTokens(sent)).toBeLessThanOrEqual(5836);
  expect(textContent(sent.messages.at(-1)!)).toBe(incoming);
  expect(JSON.stringify(sent)).toContain('进展');
  expect(JSON.stringify(sent)).not.toContain(summary);
  expect((await readSession(sessionId, { query: '最后的回复' })).matches).toHaveLength(1);
});

it('切换模型后计入完整系统提示，6103 的请求缩短工具预览仍超限时先压缩', async () => {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
  const { session } = await ensureLive(insertSession(null));
  const answer = '答'.repeat(900);
  enqueueCall('run_code', { code: 'return "A".repeat(24000)' }, 'large');
  model.server.enqueue(reply(answer));
  await session.prompt('generate');
  const incoming = '新'.repeat(6103 - followUpTokens(answer));
  await session.setModel({ ...session.model!, id: 'next-model', name: 'next-model' });
  model.server.enqueue(reply('checkpoint after model switch'));
  model.server.enqueue(reply('done'));
  await session.prompt(incoming);
  expect(model.server.requests).toHaveLength(4);
  expect(estimatePayloadTokens(request(-1))).toBeLessThanOrEqual(5836);
  expect(JSON.stringify(request(-1))).toContain('checkpoint after model switch');
  expect(textContent(request(-1).messages.at(-1)!)).toBe(incoming);
});

it('8K 窗口在上轮用量 3410、本轮输入 5768 时仍能完整接收数百字回复', async () => {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
  const { session } = await ensureLive(insertSession(null));
  const previous = reply('ok');
  previous.frames.push(mockFrames.usageFrame(3400, 10));
  model.server.enqueue(previous);
  await session.prompt('first');
  const base = followUpTokens('ok');
  const full = '答'.repeat(450);
  model.server.onRequest(() => {
    const sent = request(-1);
    const limit = sent.max_completion_tokens ?? sent.max_tokens ?? 0;
    model.server.enqueue({
      kind: 'sse',
      frames: [
        mockFrames.textDelta(full.slice(0, limit)),
        mockFrames.finishFrame(limit < full.length ? 'length' : 'stop'),
      ],
    });
  });
  await session.prompt('问'.repeat(5768 - base));
  const sent = request(-1);
  expect(estimatePayloadTokens(sent)).toBe(5768);
  expect(sent.max_completion_tokens ?? sent.max_tokens).toBeGreaterThanOrEqual(1024);
  expect(session.messages.at(-1)).toMatchObject({
    role: 'assistant',
    stopReason: 'stop',
    content: [fauxText(full)],
  });
});

it('轮前摘要无法完成时保留历史并交给原有请求流程处理', async () => {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
  const { session } = await ensureLive(insertSession(null));
  const answer = '答'.repeat(1300);
  model.server.enqueue(reply(answer));
  await session.prompt('early question');
  const summarize = vi
    .spyOn(session.modelRuntime, 'completeSimple')
    .mockResolvedValue(fauxAssistantMessage('incomplete', { stopReason: 'length' }));
  model.server.enqueue(reply('done'));
  await session.prompt('查'.repeat(5936 - estimatePayloadTokens(request(0)) - answer.length));
  expect(summarize).toHaveBeenCalledOnce();
  expect(request(1).messages.map(textContent)).toContain(answer);
  expect(session.messages.at(-1)).toMatchObject({ role: 'assistant', stopReason: 'stop' });
});

async function toolResultHistory(api: Api, modelId = 'mock-' + api) {
  model.provider.modelConfigs = {
    'mock-model': { contextWindow: 8192, maxOutputTokens: 2048, vision: true },
  };
  const sessionId = insertSession(null);
  const { session } = await ensureLive(sessionId);
  const source = { ...session.model!, id: modelId, api };
  await session.setModel(source);
  const runner = session.extensionRunner;
  const data = readFileSync('assets/credits/aletheiar/avatar.png', 'base64');
  const history: Message[] = [
    { role: 'system', content: 'test', timestamp: 1 },
    { role: 'user', content: 'read', timestamp: 1 },
  ];
  const followUp = { role: 'user' as const, content: 'check', timestamp: 3 };
  function addCalls(
    ...calls: { id: string; text?: string; externalized?: boolean; image?: boolean }[]
  ) {
    const blocks = calls.map(({ id }) => fauxToolCall('read', { path: 'sample' }, { id }));
    history.push({
      ...fauxAssistantMessage(blocks, { stopReason: 'toolUse' }),
      api,
      provider: source.provider,
      model: source.id,
    });
    for (const { id, text, externalized, image } of calls) {
      if (text === undefined) continue;
      const block = fauxText(text);
      history.push({
        role: 'toolResult',
        toolCallId: id,
        toolName: 'read',
        timestamp: 2,
        isError: !!image && api === 'google-generative-ai',
        details: externalized ? { externalizedOutput: { complete: true } } : {},
        content: image ? [block, { type: 'image', mimeType: 'image/png', data }] : [block],
      });
    }
  }
  async function send(padding = 0, prior: typeof session.messages = history, maxTokens?: number) {
    const target = session.model!;
    const context = await runner.emitContext([
      ...prior,
      { ...followUp, content: followUp.content + '查'.repeat(padding) },
    ]);
    const messages = await session.agent.convertToLlm(context);
    let before = 0;
    let fitted: unknown;
    const requestIndex = model.server.requests.length;
    // 只检查 Pi 实际发出的请求，用本地 400 结束调用，避免模拟四套响应流。
    model.server.enqueue({ kind: 'status', status: 400 });
    const response = await session.modelRuntime.complete(
      target,
      { messages },
      {
        maxTokens,
        onPayload: async (payload: unknown) => {
          before = estimatePayloadTokens(payload);
          if (target.api === 'anthropic-messages')
            await runner.emitBeforeProviderRequest(structuredClone(payload));
          fitted = await runner.emitBeforeProviderRequest(payload);
          return fitted;
        },
      },
    );
    expect(fitted, response.errorMessage).toBeDefined();
    const after = estimatePayloadTokens(fitted);
    const payload = model.server.requests[requestIndex]?.body;
    expect(payload, response.errorMessage).toBeDefined();
    return { before, after, body: JSON.stringify(payload), payload, messages };
  }
  return { sessionId, session, history, followUp, addCalls, send, data };
}

it.each([
  ['openai-completions', { max_completion_tokens: 2048 }],
  ['openai-responses', { max_output_tokens: 2048 }],
  ['anthropic-messages', { max_tokens: 2048 }],
  ['google-generative-ai', { generationConfig: { maxOutputTokens: 2048 } }],
] as const)('%s 的轮前预估与恢复输出额度后的请求一致', async (api, allowance) => {
  const { session, addCalls, history, send } = await toolResultHistory(api);
  addCalls({ id: 'missing' }, { id: 'ok', text: 'result' });
  const base = await send(0, history, 1);
  const sent = await send(5768 - base.after, history, 1);
  expect(sent.payload).toMatchObject(allowance);
  expect(estimatePayloadTokens(sent.payload)).toBe(5768);
  const system = getCurrentSystemMessage(sent.messages)!;
  const estimateAssembledWireTokens = await loadWireEstimator(api);
  expect(
    estimateAssembledWireTokens({
      model: session.model!,
      systemPrompt: getSystemMessageText(system),
      tools: system.toolsAdded ?? [],
      messages: sent.messages,
    }),
  ).toBe(5768);
});

it('旧版 max_tokens 按实际空间恢复，思考额度给最终回答留出空间', async () => {
  const { session, history, send } = await toolResultHistory('openai-completions');
  await session.setModel({
    ...session.model!,
    id: 'legacy-chat',
    api: 'openai-completions',
    compat: { maxTokensField: 'max_tokens' },
  });
  expect((await send(0, history, 1)).payload).toMatchObject({ max_tokens: 2048 });
  await session.setModel({
    ...session.model!,
    id: 'thinking',
    api: 'anthropic-messages',
    compat: undefined,
  });
  const { payload } = await send();
  const fitted = await session.extensionRunner.emitBeforeProviderRequest({
    ...(payload as object),
    max_tokens: 8192,
    thinking: { type: 'enabled', budget_tokens: 4096 },
  });
  expect(fitted).toMatchObject({ max_tokens: 2048, thinking: { budget_tokens: 2047 } });
});

it.each([true, false])(
  '自定义 Responses 切换模型后碰撞的编号不制造占位，外置结果在前 %s',
  async (savedFirst) => {
    const { session, history, followUp, addCalls, send } =
      await toolResultHistory('openai-responses');
    const prefix = 'call_' + 'x'.repeat(59);
    addCalls({ id: prefix + 'a|fc_A', text: 'answered' }, { id: prefix + 'b|fc_B' });
    history.push(followUp);
    const text = '同一份结果'.repeat(64);
    const saved = { id: 'saved', text, externalized: true };
    const ordinary = { id: 'ordinary', text };
    addCalls(...(savedFirst ? [saved, ordinary] : [ordinary, saved]));
    const target = { ...session.model!, id: 'other-responses', provider: 'dela-other' };
    session.modelRuntime.registerProvider(target.provider, {
      name: 'other',
      baseUrl: target.baseUrl,
      apiKey: 'test-only',
      api: target.api,
      models: [target],
    });
    await session.setModel(target);
    const base = await send();
    const over = await send(5936 - base.before);
    expect(over.before).toBe(5936);
    expect(estimatePayloadTokens(over.payload)).toBeLessThanOrEqual(5836);
    const { input } = over.payload as {
      input: { type?: string; call_id?: string; output?: string }[];
    };
    const results = input.filter((item) => item.type === 'function_call_output');
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ call_id: prefix, output: 'answered' });
    expect(results[savedFirst ? 1 : 2]).toMatchObject({
      call_id: 'saved',
      output: '[Externalized; session_read saved]',
    });
    expect(results[savedFirst ? 2 : 1]).toMatchObject({ call_id: 'ordinary', output: text });
  },
);

it('Gemini 2.5 的 8 次长编号调用在实际请求恰好 5836 时保留全部历史', async () => {
  const { session, history, addCalls, send } = await toolResultHistory(
    'google-generative-ai',
    'gemini-2.5-pro',
  );
  const answer = {
    kind: 'sse' as const,
    frames: [
      {
        data: {
          candidates: [
            { content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' },
          ],
        },
      },
    ],
  };
  model.server.enqueue(answer);
  await session.prompt('read');
  for (let i = 0; i < 8; i++)
    addCalls({ id: 'call_' + String(i).padStart(64, '0'), text: 'result-' + i });
  for (const message of history.slice(2)) session.sessionManager.appendMessage(message);
  session.agent.state.messages = session.sessionManager.buildSessionProjection().messages;
  const base = await send(0, session.messages, 2048);
  const summarize = vi
    .spyOn(session.modelRuntime, 'completeSimple')
    .mockResolvedValue(fauxAssistantMessage('premature'));
  model.server.enqueue(answer);
  await session.prompt('check' + '查'.repeat(5836 - estimatePayloadTokens(base.payload)));
  expect(summarize).not.toHaveBeenCalled();
  const body = request(-1);
  expect(estimatePayloadTokens(body)).toBe(5836);
  expect(JSON.stringify(body).match(/"functionResponse"/g)).toHaveLength(8);
  expect(body).toMatchObject({ generationConfig: { maxOutputTokens: 2048 } });
});

it.each([
  ['anthropic-messages', 'mock-anthropic'],
  ['google-generative-ai', 'gemini-3-pro-preview'],
] as const)('Responses 调用编号截断后相同时，切换到 %s 只缩短第二份同文结果', async (api, id) => {
  const { session, history, followUp, addCalls, send } =
    await toolResultHistory('openai-responses');
  const prefix = 'call_' + 'a'.repeat(60);
  addCalls({ id: prefix + '_1', text: 'answered' }, { id: prefix + '_2' });
  history.push(followUp);
  const ordinary = '相同结果'.repeat(80);
  addCalls({ id: 'ordinary', text: ordinary }, { id: 'saved', text: ordinary, externalized: true });
  await session.setModel({ ...session.model!, api, id });
  const base = await send();
  expect(base.body.split(JSON.stringify(ordinary))).toHaveLength(3);
  expect(base.body).not.toContain('No result provided');
  const over = await send(5936 - base.before);
  expect(over.before).toBe(5936);
  expect(estimatePayloadTokens(over.payload)).toBeLessThanOrEqual(5836);
  const parts = over.body.split(JSON.stringify(ordinary));
  expect(parts).toHaveLength(2);
  expect(parts[1]).toContain('[Externalized; session_read saved]');
});

it.each([
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
] as const)('%s 缩短末尾有孤立代理字符的预览时保留相邻的替换字符', async (api) => {
  const { addCalls, send } = await toolResultHistory(api);
  const text = '正文📄'.repeat(100);
  const ordinary = text + '\uFFFD';
  addCalls(
    { id: 'ordinary', text: ordinary },
    { id: 'saved', text: text + '\uD800', externalized: true },
  );
  const base = await send();
  const over = await send(5936 - base.before);
  expect(over.before).toBe(5936);
  expect(estimatePayloadTokens(over.payload)).toBeLessThanOrEqual(5836);
  expect(over.body).toContain(JSON.stringify(ordinary));
  expect(over.body).toContain('[Externalized; session_read saved]');
  expect(over.body.split(text)).toHaveLength(2);
});

it.each(['gemini-2.5-pro', 'gemini-3-pro-preview'])(
  '%s 的 HTTP 正文恰好达到上限时保留已确认的预览',
  async (id) => {
    const { session, addCalls, send } = await toolResultHistory('google-generative-ai', id);
    const preview = '保留'.repeat(160);
    addCalls({ id: 'saved', text: preview, externalized: true });
    const base = await send();
    await session.extensionRunner.emitMessageEnd({
      type: 'message_end',
      message: fauxAssistantMessage('ok'),
    });
    const padding = 5836 - estimatePayloadTokens(base.payload);
    const within = await send(padding);
    expect(within.before).toBe(5836);
    expect(estimatePayloadTokens(within.payload)).toBe(5836);
    expect(within.body.replace('查'.repeat(padding), '')).toBe(base.body);
    expect(within.body).toContain(preview);
  },
);

it.each([
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
] as const)('8K 窗口按 %s 组装后的请求先缩短新预览，保留图片', async (api) => {
  const { session, history, followUp, addCalls, send, data } = await toolResultHistory(api);
  const previous = '旧'.repeat(240);
  const recent = '新'.repeat(240);
  addCalls({ id: 'old', text: previous, externalized: true });
  // Gemini 省略调用编号，多次调用时中间消息足以误报超限。
  if (api === 'google-generative-ai')
    for (let i = 0; i < 8; i++) addCalls({ id: 'call_' + String(i).padStart(24, '0'), text: 'ok' });
  const base = await send();
  await session.extensionRunner.emitMessageEnd({
    type: 'message_end',
    message: fauxAssistantMessage('ok'),
  });
  for (const size of [5740, 5836]) {
    const padding = size - base.before;
    const within = await send(padding);
    expect(within.after).toBe(size);
    expect(within.body.replace('查'.repeat(padding), '')).toBe(base.body);
  }

  history.push(followUp);
  const id = api === 'openai-responses' ? 'call_new|fc_new' : 'call_new';
  addCalls({ id, text: recent, externalized: true, image: true });
  const mixed = await send();
  const over = await send(5858 - mixed.before);
  expect(over.before).toBe(5858);
  expect(over.after).toBeLessThanOrEqual(5836);
  expect(over.body).toContain(previous);
  expect(over.body).toContain('session_read ' + id);
  expect(over.body).not.toContain(recent);
  expect(over.body).toContain(data);

  const both = await send(6100 - mixed.before);
  expect(both.after).toBeLessThanOrEqual(5836);
  expect(both.body).not.toContain(previous);
  expect(both.body).toContain(data);
});

it.each([
  ['anthropic-messages', 'call_old|fc_old'],
  ['openai-completions', 'call_long|fc_' + 'x'.repeat(400)],
] as const)('从 Responses 切换到 %s 后缩短预览仍能按原编号查回', async (api, id) => {
  const { session, addCalls, send } = await toolResultHistory('openai-responses');
  const preview = '旧'.repeat(320);
  addCalls({ id, text: preview, externalized: true });
  await session.setModel({ ...session.model!, id: 'mock-' + api, api });
  const base = await send();
  expect(base.body).toContain(preview);
  expect(base.body).not.toContain(id);
  const over = await send(5936 - base.before);
  expect(over.before).toBe(5936);
  expect(over.after).toBeLessThanOrEqual(5836);
  expect(estimatePayloadTokens(over.payload)).toBeLessThanOrEqual(5836);
  expect(over.body).toContain('session_read ' + id);
  expect(over.body).not.toContain(preview);
});

async function externalizedResponsesHistory(answer?: string) {
  const { sessionId, session, send } = await toolResultHistory('openai-responses');
  const item = {
    type: 'function_call',
    call_id: 'call_old',
    id: 'fc_' + 'x'.repeat(400),
    name: 'run_code',
    arguments: JSON.stringify({ code: 'return "A".repeat(24000)' }),
  };
  const completed = { data: { type: 'response.completed', response: { status: 'completed' } } };
  model.server.enqueue({
    kind: 'sse',
    frames: [{ data: { type: 'response.output_item.done', output_index: 0, item } }, completed],
  });
  const message = {
    type: 'message',
    id: 'msg_1',
    role: 'assistant',
    content: [{ type: 'output_text', text: answer }],
  };
  model.server.enqueue({
    kind: 'sse',
    frames: answer
      ? [{ data: { type: 'response.output_item.done', output_index: 0, item: message } }, completed]
      : [completed],
  });
  await session.prompt('generate');
  const saved = session.messages.find((message) => message.role === 'toolResult')!;
  expect(saved).toMatchObject({
    toolCallId: 'call_old|' + item.id,
    details: { externalizedOutput: { complete: true, originalBytes: 24000 } },
  });
  const preview = textOf(saved.content);
  expect(preview).toMatch(/^A+.*A+\nRecover/s);
  const selector = recoveryHint(preview).toolCallId;
  expect(selector).toMatch(/^sha256:[a-f0-9]{16}$/);
  return { sessionId, session, send, selector, preview };
}

it.each([
  ['openai-completions', 'mock-completions'],
  ['anthropic-messages', 'mock-anthropic'],
  ['google-generative-ai', 'gemini-2.5-pro'],
  ['google-generative-ai', 'gemini-3-pro-preview'],
] as const)('Responses 的 412 字符调用编号切换到 %s %s 后仍能从短提示恢复全文', async (api, id) => {
  const { sessionId, session, send, selector } = await externalizedResponsesHistory();
  await session.setModel({ ...session.model!, api, id });
  const base = await send(0, session.messages);
  expect(base.body).toContain('AAAAA');
  const over = await send(5936 - base.before, session.messages);
  expect(over.before).toBe(5936);
  expect(estimatePayloadTokens(over.payload)).toBeLessThanOrEqual(5836);
  expect(over.body).toContain('[Externalized; session_read ' + selector + ']');
  expect(over.before - estimatePayloadTokens(over.payload)).toBeGreaterThanOrEqual(165);
  expect(over.body).not.toContain('AAAAA');
  expect(await readSession(sessionId, { toolCallId: selector, limit: 24000 })).toMatchObject({
    toolCallId: selector,
    verified: true,
    text: 'A'.repeat(24000),
    nextOffset: null,
  });
  await session.setModel({ ...session.model!, api, id });
  const summarize = vi
    .spyOn(session.modelRuntime, 'completeSimple')
    .mockResolvedValue(fauxAssistantMessage('premature'));
  model.server.enqueue({ kind: 'status', status: 400 });
  await session.prompt('check' + '查'.repeat(5936 - base.before));
  expect(summarize).not.toHaveBeenCalled();
  expect(JSON.stringify(request(-1))).toContain('[Externalized; session_read ' + selector + ']');
  expect(estimatePayloadTokens(request(-1))).toBeLessThanOrEqual(5836);
});

const sonnet = getBuiltinModel('anthropic', 'claude-sonnet-4-6');
const nova = getBuiltinModel('openrouter', 'amazon/nova-lite-v1');

async function setLocalModel(session: AgentSession, target: Model<Api>) {
  await session.setModel({
    ...target,
    provider: session.model!.provider,
    baseUrl: model.server.baseUrl,
    contextWindow: 8192,
    maxTokens: 2048,
  });
  if (target.reasoning) session.setThinkingLevel('high');
}

function enqueueModelReply(api: Api, text: string) {
  if (api === 'anthropic-messages') {
    const events = [
      { type: 'message_start', message: { id: 'msg_1', usage: {} } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
      { type: 'message_stop' },
    ];
    model.server.enqueue({
      kind: 'sse',
      sendDone: false,
      frames: events.map((data) => ({ event: data.type, data })),
    });
  } else if (api === 'google-generative-ai') {
    const candidate = { content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' };
    model.server.enqueue({
      kind: 'sse',
      sendDone: false,
      frames: [{ data: { candidates: [candidate] } }],
    });
  } else if (api === 'openai-responses') {
    const item = {
      type: 'message',
      id: 'msg_1',
      role: 'assistant',
      content: [{ type: 'output_text', text }],
    };
    model.server.enqueue({
      kind: 'sse',
      frames: [
        { data: { type: 'response.output_item.done', output_index: 0, item } },
        { data: { type: 'response.completed', response: { status: 'completed' } } },
      ],
    });
  } else model.server.enqueue(reply(text));
}

function outputLimit(payload: ReturnType<typeof request>) {
  return (
    payload.max_completion_tokens ??
    payload.max_tokens ??
    payload.max_output_tokens ??
    payload.generationConfig?.maxOutputTokens
  );
}

async function sessionWithLongReply(retained: string) {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
  const live = await ensureLive(insertSession(null));
  model.server.enqueue(reply('early answer'));
  await live.session.prompt('问'.repeat(820));
  const answer = reply(retained);
  answer.frames.push(mockFrames.usageFrame(3000, retained.length));
  model.server.enqueue(answer);
  await live.session.prompt('continue');
  return live;
}

it.each([
  sonnet,
  nova,
  getBuiltinModel('google', 'gemini-3-flash-preview'),
  getBuiltinModel('openai', 'gpt-4.1'),
  getBuiltinModel('google', 'gemini-2.5-pro'),
])('切换到 $id 后按 8K 窗口分别恢复轮前摘要和主请求的输出额度', async (target) => {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
  const { session } = await ensureLive(insertSession(null));
  model.server.enqueue(reply('a'.repeat(6400)));
  await session.prompt('q'.repeat(8000));
  await setLocalModel(session, target);
  await expectCompactedRequest(session, '查'.repeat(1000));
  const checkpointTokens = estimatePayloadTokens(request(-2));
  expect(checkpointTokens).toBeGreaterThanOrEqual(3875);
  expect(checkpointTokens).toBeLessThan(4100);
});

it.each([sonnet, nova])('$id 采纳后台摘要后仅剩一条长回复时仍可在轮前压缩', async (target) => {
  const retained = '答'.repeat(1900);
  const { session, harness } = await sessionWithLongReply(retained);
  await setLocalModel(session, target);
  enqueueModelReply(target.api, 'earlier checkpoint');
  expect(harness.maybeStartBackgroundCompaction()).toBe(true);
  await vi.waitFor(() => expect(harness.adoptReadyCompaction()).toBeGreaterThan(0));
  expect(session.messages.filter((m) => m.role !== 'system').map((m) => m.role)).toEqual([
    'compactionSummary',
    'assistant',
  ]);
  await expectCompactedRequest(session, '查'.repeat(2100));
  const checkpoint = JSON.stringify(request(-2));
  expect(checkpoint).toContain('earlier checkpoint');
  expect(checkpoint).toContain(retained);
});

it('历史只剩摘要时，即使新请求超限也不重复压缩摘要', async () => {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
  const { session } = await ensureLive(insertSession(null));
  const summary = '旧'.repeat(2000);
  session.sessionManager.appendCompaction(summary, null, 6000);
  session.agent.state.messages = session.sessionManager.buildSessionProjection().messages;
  const answer = reply('done');
  answer.frames.push(mockFrames.usageFrame(4500, 10));
  model.server.enqueue(answer);
  await session.prompt('查'.repeat(1800));
  expect(model.server.requests).toHaveLength(1);
  expect(estimatePayloadTokens(request(0))).toBeGreaterThan(5836);
  expect(JSON.stringify(request(0))).toContain(summary);
});

async function expectCompactedRequest(session: AgentSession, prompt: string) {
  const dispatched = vi.spyOn(session.modelRuntime, 'streamSimple');
  const previous = model.server.requests.length;
  enqueueModelReply(session.model!.api, '进展'.repeat(80));
  enqueueModelReply(session.model!.api, 'done');
  await session.prompt(prompt);
  expect(
    session.sessionManager.getBranch().findLast((entry) => entry.type === 'compaction'),
  ).toMatchObject({
    fromHook: true,
    details: { preTurnOverflow: true },
  });
  expect(model.server.requests).toHaveLength(previous + 2);
  expect(outputLimit(request(-2))).toBe(221);
  const payload = request(-1);
  expect(outputLimit(payload)).toBe(2048);
  expect(session.messages.at(-1)).toMatchObject({ role: 'assistant', stopReason: 'stop' });
  expect(JSON.stringify(payload)).toContain('进展');
  expect(JSON.stringify(payload)).toContain(prompt);
  const tokens = estimatePayloadTokens(payload);
  expect(tokens).toBeLessThanOrEqual(5836);
  const [target, { messages }] = dispatched.mock.calls.at(-1)!;
  const system = getCurrentSystemMessage(messages)!;
  const tools = system.toolsAdded!;
  expect(tools.filter((tool) => tool.constrainedSampling).map((tool) => tool.name)).toEqual(
    expect.arrayContaining(['read', 'bash', 'edit', 'write']),
  );
  const estimate = await loadWireEstimator(target.api);
  expect(
    estimate({
      model: target,
      tools,
      messages,
      systemPrompt: getSystemMessageText(system),
      sessionId: session.sessionId,
      thinkingLevel: session.thinkingLevel,
      thinkingBudgets: session.settingsManager.getThinkingBudgets(),
    }),
  ).toBe(tokens);
  return payload;
}

it.each([
  { target: sonnet, before: 6103 },
  { target: nova, before: 6053 },
] as const)(
  '切换到 $target.id 后严格工具预览缩短仍超限时先压缩，再恢复输出额度',
  async ({ target, before }) => {
    const { session, selector, preview } = await externalizedResponsesHistory('答'.repeat(1300));
    await setLocalModel(session, target);
    const sample = async (prompt: string) => {
      const context = await session.extensionRunner.emitContext([
        ...session.messages,
        { role: 'user', content: [fauxText(prompt)], timestamp: 3 },
      ]);
      const messages = await session.agent.convertToLlm(context);
      model.server.enqueue({ kind: 'status', status: 400 });
      let beforeShortening = '';
      await session.modelRuntime.completeSimple(
        session.model!,
        { messages },
        {
          reasoning: session.thinkingLevel === 'off' ? undefined : session.thinkingLevel,
          sessionId: session.sessionId,
          onPayload(payload) {
            beforeShortening = JSON.stringify(payload);
            return session.extensionRunner.emitBeforeProviderRequest(payload);
          },
        },
      );
      return beforeShortening;
    };
    const base = await sample('check');
    const incoming = 'check' + '查'.repeat(before - estimateTextTokens(base));
    const original = await sample(incoming);
    expect(estimateTextTokens(original)).toBe(before);
    // 原预览含临时路径，按本次请求的实际长度独立计算替换后的大小。
    const stub = '[Externalized; session_read ' + selector + ']';
    expect(original).toContain(JSON.stringify(preview));
    const expected = JSON.parse(
      original.replace(JSON.stringify(preview), JSON.stringify(stub)),
    ) as ReturnType<typeof request>;
    const shortened = estimatePayloadTokens(expected);
    const outputKey = target.api === 'anthropic-messages' ? 'max_tokens' : 'max_completion_tokens';
    expected[outputKey] = 8192 - shortened - Math.floor(0.05 * (8192 - 2048));
    expect(request(-1)).toEqual(expected);
    expect(estimatePayloadTokens(request(-1))).toBeGreaterThan(5836);
    const payload = await expectCompactedRequest(session, incoming);
    if (target.api === 'anthropic-messages') {
      expect(payload).toMatchObject({
        thinking: { type: 'adaptive' },
        output_config: { effort: 'high' },
      });
    }
    const strictTools = ['read', 'bash', 'edit', 'write'].map((name) => {
      const tool = expect.objectContaining({ name, strict: true });
      return target.api === 'anthropic-messages'
        ? tool
        : expect.objectContaining({ function: tool });
    });
    expect(payload.tools).toEqual(expect.arrayContaining(strictTools));
  },
);

it.each([
  getBuiltinModel('google', 'gemini-3-flash-preview'),
  sonnet,
  nova,
  getBuiltinModel('openai', 'gpt-4.1'),
  getBuiltinModel('google', 'gemini-2.5-pro'),
  getBuiltinModel('openai', 'gpt-5'),
  getBuiltinModel('groq', 'openai/gpt-oss-120b'),
  getBuiltinModel('anthropic', 'claude-haiku-4-5'),
])('$id 压缩后按原工具声明和思考设置复核 8K 窗口', async (target) => {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
  const { session } = await ensureLive(insertSession(null));
  model.server.enqueue(reply('答'.repeat(100)));
  await session.prompt('问'.repeat(1000));
  await setLocalModel(session, target);
  const payload = await expectCompactedRequest(session, '查'.repeat(2100));
  if (target.id === 'gemini-3-flash-preview') {
    expect(payload).toMatchObject({ toolConfig: { functionCallingConfig: { mode: 'VALIDATED' } } });
  }
});

it('同一轮复用调用编号时，提示、搜索和工具列表都能分别找回两份原文', async () => {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
  const sessionId = insertSession(null);
  for (const letter of ['A', 'B'])
    enqueueCall('run_code', { code: 'return "' + letter + '".repeat(24000)' }, 'call_0');
  model.server.enqueue(reply('done'));
  await askSession(sessionId, askInput('generate'));
  const previews = request(2)
    .messages.filter((message) => message.role === 'tool')
    .map(textContent);
  expect(previews).toHaveLength(2);
  const selectors = previews.map((text) => recoveryHint(text).toolCallId);
  for (const [index, letter] of ['A', 'B'].entries()) {
    const text = letter.repeat(24000);
    const toolCallId = selectors[index];
    const digest = createHash('sha256').update(text).digest('hex');
    expect(toolCallId).toBe('call_0#' + digest.slice(0, 16));
    expect(await readSession(sessionId, { toolCallId, limit: 24000 })).toMatchObject({
      toolCallId,
      verified: true,
      text,
      nextOffset: null,
    });
    const { matches } = await readSession(sessionId, { query: letter.repeat(20) });
    expect(matches[0].toolMatches).toMatchObject([{ toolCallId }]);
  }
  const { matches } = await readSession(sessionId, { query: 'run_code' });
  const ids = selectors.map((toolCallId) => ({ toolCallId }));
  expect(matches[0].toolMatches).toMatchObject(ids);
  const detail = await readSession(sessionId, { turnId: matches[0].turnId, includeTools: true });
  expect(detail.turns[0].tools).toMatchObject(ids);
  expect(await readSession(sessionId, { toolCallId: 'call_0', limit: 3 })).toMatchObject({
    verified: true,
    text: 'BBB',
  });
});

it('同编号的孤立代理码元和替换字符可分别按短提示在当前会话查回', async () => {
  const sessionId = insertSession(null);
  const { session } = await ensureLive(sessionId);
  const toolCallId = 'call_0';
  const texts = ['\uD800', '\uFFFD'].map((suffix) => 'A'.repeat(24000) + suffix);
  const manager = session.sessionManager;
  manager.appendMessage({ role: 'user', content: 'read both', timestamp: 1 });
  manager.appendMessage(
    fauxAssistantMessage(
      texts.map((_, path) => fauxToolCall('read', { path }, { id: toolCallId })),
      { stopReason: 'toolUse' },
    ),
  );
  const selectors = texts.map((text) => {
    const saved = outputs.externalizeLargeToolOutput({
      sessionId,
      toolCallId,
      toolName: 'read',
      content: [fauxText(text)],
      maxTokens: 1500,
    });
    manager.appendMessage({
      role: 'toolResult',
      toolName: 'read',
      toolCallId,
      timestamp: 2,
      content: saved.content,
      details: { externalizedOutput: { ...saved.ref! } },
      isError: false,
    });
    return recoveryHint(textOf(saved.content)).toolCallId;
  });
  expect(selectors[0]).not.toBe(selectors[1]);
  for (const [index, selector] of selectors.entries()) {
    const page = await readSession(sessionId, { toolCallId: selector, limit: 24001 });
    expect(page).toMatchObject({ sessionId, verified: true, text: texts[index], nextOffset: null });
  }
  const { matches } = await readSession(sessionId, { query: 'read' });
  const detail = await readSession(sessionId, { turnId: matches[0].turnId, includeTools: true });
  expect(detail.turns[0].tools).toMatchObject(
    selectors.map((toolCallId, path) => ({
      toolCallId,
      inputPreview: JSON.stringify({ path }),
    })),
  );
});

it('空调用编号在原预览和超限短提示中都能按内容摘要查回', async () => {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 8192, maxOutputTokens: 2048 } };
  const sessionId = insertSession(null);
  const { session } = await ensureLive(sessionId);
  enqueueCall('run_code', { code: 'return "Z".repeat(24000)' }, '');
  model.server.enqueue(reply('done'));
  await session.prompt('generate');
  const first = request(1);
  expect(first.messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: '' });
  const preview = textContent(first.messages.at(-1)!);
  const { toolCallId } = recoveryHint(preview);
  expect(toolCallId).toMatch(/^sha256:[a-f0-9]{16}$/);
  expect(
    session.agent.state.tools.find((tool) => tool.name === 'session_read')?.parameters,
  ).toMatchObject({ required: [] });
  expect(await readSession(sessionId, { toolCallId })).toMatchObject({ sessionId, verified: true });
  model.server.enqueue(reply('done'));
  await session.prompt('查'.repeat(5876 - estimatePayloadTokens(first)));
  expect(model.server.requests).toHaveLength(3);
  const next = request(2);
  expect(estimatePayloadTokens(next)).toBeLessThanOrEqual(5836);
  expect(textContent(next.messages.find((message) => message.role === 'tool')!)).toBe(
    '[Externalized; session_read ' + toolCallId + ']',
  );
  expect(await readSession(sessionId, { toolCallId, limit: 24000 })).toMatchObject({
    toolCallId,
    verified: true,
    text: 'Z'.repeat(24000),
  });
  const { matches } = await readSession(sessionId, { query: 'ZZZZZ' });
  expect(matches[0].toolMatches).toMatchObject([{ toolCallId }]);
  const detail = await readSession(sessionId, { turnId: matches[0].turnId, includeTools: true });
  expect(detail.turns[0].tools).toMatchObject([{ toolCallId }]);
});

it.each(['user', 'assistant'] as const)(
  'Gemini 2.5 在 %s 前补齐未应答调用后只缩短可查回的预览',
  async (role) => {
    const { history, followUp, addCalls, send } = await toolResultHistory(
      'google-generative-ai',
      'gemini-2.5-pro',
    );
    const ordinary = 'ORDINARY_KEEP_INTACT_' + '原'.repeat(240);
    addCalls({ id: 'unanswered' });
    if (role === 'user') history.push(followUp);
    // 两份结果的文字相同时，只有算上 Pi 补入的占位才能区分它们。
    addCalls(
      { id: 'ordinary', text: ordinary },
      {
        id: 'recoverable',
        text: role === 'user' ? '新'.repeat(240) : ordinary,
        externalized: true,
      },
    );
    const base = await send();
    const over = await send(5842 - base.before);
    expect(over.before).toBe(5842);
    expect(over.after).toBeLessThanOrEqual(5836);
    expect(estimatePayloadTokens(over.payload)).toBeLessThanOrEqual(5836);
    const { contents } = over.payload as {
      contents: { parts: { functionResponse?: unknown }[] }[];
    };
    const responses = contents.flatMap(({ parts }) =>
      parts.flatMap(({ functionResponse }) => (functionResponse ? [functionResponse] : [])),
    );
    expect(responses).toEqual([
      { name: 'read', response: { error: 'No result provided' } },
      { name: 'read', response: { output: ordinary } },
      { name: 'read', response: { output: '[Externalized; session_read recoverable]' } },
    ]);
  },
);

it.each([
  [8192, 'parallel', 'text'],
  [8192, 'sequential', 'text'],
  [16384, 'parallel', 'text'],
  [16384, 'sequential', 'text'],
  [8192, 'parallel', 'longTitle'],
  [8192, 'parallel', 'image'],
  [8192, 'parallel', 'imageLongIds'],
  [16384, 'parallel', 'image'],
] as const)(
  '窗口 %i 下九次 %s 续读共用下一次请求的预算，输入 %s',
  async (contextWindow, mode, input) => {
    const png = input.startsWith('image')
      ? readFileSync('assets/credits/aletheiar/avatar.png')
      : undefined;
    model.provider.modelConfigs = {
      'mock-model': { contextWindow, maxOutputTokens: 2048, vision: !!png },
    };
    const sessionId = insertSession(null);
    const { session } = await ensureLive(sessionId);
    session.agent.toolExecution = mode;
    const toolCallId = input === 'imageLongIds' ? 'call_run_code_123456789012345' : 'large';
    enqueueCall('run_code', { code: "return '查📄\"\\n'.repeat(16000)" }, toolCallId);
    const reads = Array.from({ length: 9 }, (_, offset) => ({
      id: input === 'imageLongIds' ? 'call_' + String(offset).padStart(24, '0') : 'read-' + offset,
      args: { sessionId, toolCallId, offset, limit: 64000 },
    }));
    enqueueCalls('session_read', reads);
    model.server.enqueue(reply('done'));
    await askSession(sessionId, {
      ...askInput(input === 'longTitle' ? '查'.repeat(60) : 'read'),
      images: png ? [stageChatMedia('image.png', png)] : [],
    });
    const next = request(2);
    const { hardLine } = computeCompactionBudgets(contextWindow, 2048);
    if (contextWindow === 8192) expect(hardLine).toBe(5836);
    for (const { body } of model.server.requests)
      expect(estimatePayloadTokens(body)).toBeLessThanOrEqual(hardLine);
    expect(request(1).messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: toolCallId });
    expect(next.messages.find((message) => message.role === 'tool')).toEqual(
      request(1).messages.at(-1),
    );
    if (png) expect(JSON.stringify(next)).toContain(png.toString('base64'));
    const results = next.messages.slice(-9);
    expect(results).toMatchObject(reads.map(({ id }) => ({ role: 'tool', tool_call_id: id })));
    const pages = results.map((message) => JSON.parse(textContent(message)));
    for (const [offset, page] of pages.entries()) {
      if (input === 'longTitle' || (png && contextWindow === 8192)) {
        expect(page).toEqual({ found: true, budgetExhausted: true, nextOffset: offset });
      } else {
        expect(page).toMatchObject({ verified: true, offset });
        expect(page.nextOffset).toBeGreaterThan(offset);
      }
    }
  },
);

it('16K 窗口并行读取九份 JSON 时按请求中转义后的大小限制结果', async () => {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 16384, maxOutputTokens: 2048 } };
  const sessionId = insertSession(null);
  const path = 'data.json';
  const text = JSON.stringify(Array(300).fill({ k: 'v' }));
  writeFileSync(join(row(sessionId).cwd!, path), text);
  const { session } = await ensureLive(sessionId);
  session.agent.toolExecution = 'parallel';
  enqueueCalls(
    'read',
    Array.from({ length: 9 }, (_, index) => ({ id: 'json-' + index, args: { path } })),
  );
  model.server.enqueue(reply('done'));
  await askSession(sessionId, askInput('read'));
  const next = request(1);
  expect(estimatePayloadTokens(next)).toBeLessThanOrEqual(
    computeCompactionBudgets(16384, 2048).hardLine,
  );
  for (const [index, message] of next.messages.slice(-9).entries()) {
    const toolCallId = 'json-' + index;
    expect(textContent(message)).toContain('session_read');
    expect(outputs.readExternalizedOutput({ sessionId, toolCallId })).toMatchObject({
      verified: true,
      text,
    });
  }
});

it.each([
  [8192, 1024],
  [8192, 2048],
  [16384, 2048],
])(
  '窗口 %i 预留 %i 后限制工具预览，session_read 分页还原全部输出',
  async (contextWindow, maxOutputTokens) => {
    model.provider.modelConfigs = { 'mock-model': { contextWindow, maxOutputTokens } };
    const id = insertSession(null);
    const toolCallId = 'long';
    const logs = '测试📄"\n'.repeat(8_000);
    const original =
      contextWindow === 8192
        ? `<console_output>\n${logs}\n</console_output>\n${'回'.repeat(8_000)}`
        : logs;
    if (contextWindow === 8192) {
      enqueueCall(
        'run_code',
        {
          code: `console.log('测试📄"\\n'.repeat(8000)); return "回".repeat(8000)`,
        },
        toolCallId,
      );
    } else {
      const name = 'mcp__large__read';
      vi.spyOn(mcp, 'mcpToolDescriptors').mockResolvedValue({
        serverNames: ['large'],
        descriptors: [
          {
            source: 'mcp',
            serverName: 'large',
            definition: {
              name,
              label: name,
              description: name,
              parameters: { type: 'object', properties: {} } as ToolDefinition['parameters'],
              execute: async () => ({
                content: [{ type: 'text', text: original }],
                details: undefined,
              }),
            },
          },
        ],
      });
      enqueueCall(name, {}, toolCallId);
    }
    model.server.enqueue(reply('done'));
    await askSession(id, askInput('generate'));
    const preview = textContent(request(1).messages.at(-1)!);
    const { hardLine, maxToolOutputTokens } = computeCompactionBudgets(
      contextWindow,
      maxOutputTokens,
    );
    expect(estimateTextTokens(preview)).toBeLessThanOrEqual(
      Math.min(2000, Math.floor(Math.floor(hardLine / 4) * 0.6)),
    );
    const hint = recoveryHint(preview);
    expect(hint).toEqual({
      sessionId: id,
      toolCallId:
        toolCallId + '#' + createHash('sha256').update(original).digest('hex').slice(0, 16),
      offset: 0,
      limit: Math.floor(maxToolOutputTokens * 0.6),
    });
    enqueueCall('session_read', hint);
    model.server.enqueue(reply('recovered'));
    await askSession(id, askInput('recover'));
    const first = request(-1);
    expect(estimateTextTokens(JSON.stringify(first))).toBeLessThan(hardLine);
    const { session } = await ensureLive(id);
    const read = session.agent.state.tools.find((tool) => tool.name === 'session_read')!;
    let recovered = '';
    let offset = 0;
    for (;;) {
      const text =
        offset === 0
          ? textContent(first.messages.at(-1)!)
          : textOf((await read.execute('recover', { ...hint, offset, limit: 64_000 })).content);
      expect(estimateTextTokens(text)).toBeLessThanOrEqual(maxToolOutputTokens);
      expect(estimateTextTokens(preview + text)).toBeLessThan(hardLine);
      const page = JSON.parse(text);
      expect(page.verified).toBe(true);
      expect(page.offset).toBe(offset);
      expect(page.text.length).toBeGreaterThan(0);
      recovered += page.text;
      if (page.nextOffset === null) break;
      offset += Array.from(page.text).length;
      expect(page.nextOffset).toBe(offset);
    }
    expect(recovered).toBe(original);
  },
  30_000,
);

it('MCP 子调用能解析完整的大 JSON，顶层与按需调用能按外层编号取回全文', async () => {
  await connect('direct');
  const id = insertSession(null);
  const target = 'mcp__direct__echo';
  enqueueCall('run_code', {
    code: `const message = JSON.stringify({value: "x".repeat(50000)});
      return JSON.parse((await tools.${target}({message})).output.slice(5)).value.length;`,
  });
  const message = 'a'.repeat(40000) + 'recover' + 'z'.repeat(40000);
  enqueueCall(target, { message }, 'direct-large');
  model.server.enqueue(reply('direct'));
  await askSession(id, askInput('read'));
  expect(await readSession(id, { toolCallId: 'run_code' })).toMatchObject({ text: '50000' });
  await connect('deferred', 65);
  capabilities.setBuiltinCapabilities(['run_code'], false);
  enqueueCall('mcp_invoke', { tool_name: 'mcp__deferred__echo', arguments: { message } }, 'outer');
  model.server.enqueue(reply('deferred'));
  await askSession(id, askInput('read more'));
  for (const toolCallId of ['direct-large', 'outer']) {
    expect(await readSession(id, { toolCallId, offset: 40005, limit: 7 })).toMatchObject({
      verified: true,
      text: 'recover',
      totalChars: message.length + 5,
    });
  }
}, 30_000);

it.each([true, false])(
  '70 个 MCP 工具按需搜索，编排开关 %s 时走对应的 Pi 嵌套调用',
  async (ptc) => {
    await connect('library', 67);
    capabilities.setBuiltinCapabilities(['run_code'], ptc);
    const id = insertSession(null);
    const path = join(row(id).cwd!, 'sample.txt');
    writeFileSync(path, 'read-value');
    const target = 'mcp__library__lookup_0';
    enqueueCall('tool_search', { query: '图书馆借阅记录' });
    if (ptc) {
      enqueueCall('run_code', {
        description: '借阅统计',
        code: `
      const [file, lookup] = await Promise.all([
        tools.read({path:"sample.txt"}), tools["${target}"]({count:"7"})
      ]);
      return file.output + ":" + lookup.output;`,
      });
      enqueueCall('edit', {
        path: 'sample.txt',
        edits: [{ oldText: 'read-value', newText: 'updated' }],
      });
    } else enqueueCall('mcp_invoke', { tool_name: target, arguments: { count: '7' } });
    model.server.enqueue(reply('done'));
    const chat = await askSession(id, askInput('lookup'));
    for (const { body } of model.server.requests) {
      const { tools, messages } = body as ReturnType<typeof request>;
      const names = tools.map((tool) => tool.function.name);
      expect(names.filter((name) => name.startsWith('mcp__'))).toEqual([]);
      expect(names).toContain(ptc ? 'run_code' : 'mcp_invoke');
      expect(names).not.toContain(ptc ? 'mcp_invoke' : 'run_code');
      expect(
        messages.filter(
          (message) =>
            message.role === 'user' && textContent(message).includes('<deferred-tool-catalog>'),
        ),
      ).toHaveLength(1);
    }
    const results = chat.messages.flatMap((message) => message.toolResults ?? []);
    expect(JSON.parse(results[0]!.output!.text).hits[0]).toMatchObject({
      name: target,
      input_schema: { properties: { count: { type: 'integer' } } },
    });
    expect(results[1]?.output?.text).toContain(ptc ? 'read-value:number:7' : 'number:7');
    expect(results[1]?.children?.map((child) => child.name)).toEqual(
      ptc ? ['read', target] : [target],
    );
    if (ptc) expect(readFileSync(path, 'utf8')).toBe('updated');
  },
  30_000,
);

function mockIdLookup() {
  const name = 'mcp__lookup__ids';
  const execute = vi.fn(async (_id: string, { id }: { id: string }) => ({
    content: [{ type: 'text' as const, text: id }],
    details: undefined,
  }));
  const integer = { allOf: [{ type: 'integer' }] };
  vi.spyOn(mcp, 'mcpToolDescriptors').mockResolvedValue({
    serverNames: ['lookup'],
    descriptors: [
      {
        source: 'mcp',
        serverName: 'lookup',
        definition: {
          name,
          label: name,
          description: name,
          execute,
          parameters: {
            type: 'object',
            properties: { id: { type: 'string' }, count: integer },
            patternProperties: { '^ids$': { type: 'array', items: integer } },
          } as ToolDefinition['parameters'],
        },
      },
    ],
  });
  return { name, execute };
}

it('同一回复省略两个调用编号时只拦截第二次调用的不安全整数', async () => {
  const { name, execute } = mockIdLookup();
  const sessionId = insertSession(null);
  enqueueCalls(name, [{ args: { id: 'safe-1' } }, { args: { id: 9007199254740992 } }]);
  model.server.enqueue(reply('done'));
  await askSession(sessionId, askInput('lookup'));
  const { session } = await ensureLive(sessionId);
  expect(session.messages.filter((message) => message.role === 'toolResult')).toMatchObject([
    { toolCallId: '', isError: false, content: [{ type: 'text', text: 'safe-1' }] },
    { toolCallId: '', isError: true },
  ]);
  expect(execute.mock.calls.map((call) => call[1])).toEqual([{ id: 'safe-1' }]);
});

it('两个调用编号都为空时，第一次格式错误不会放过第二次的不安全整数', async () => {
  const { name, execute } = mockIdLookup();
  const sessionId = insertSession(null);
  enqueueCalls(name, [
    { id: '', args: { id: {} } },
    { id: '', args: '{"id":9007199254740993}' },
  ]);
  model.server.enqueue(reply('done'));
  await askSession(sessionId, askInput('lookup'));
  const { session } = await ensureLive(sessionId);
  expect(session.messages.filter((message) => message.role === 'toolResult')).toMatchObject([
    { toolCallId: '', isError: true },
    { toolCallId: '', isError: true },
  ]);
  expect(execute).not.toHaveBeenCalled();
});

it('内置 read 拦截会被转换成路径的不安全整数，保留同编号的有效调用', async () => {
  const sessionId = insertSession(null);
  const path = '9007199254740992';
  writeFileSync(join(row(sessionId).cwd!, path), 'ok');
  enqueueCalls('read', [
    { id: '', args: { path: {} } },
    { id: '', args: '{"path":9007199254740993}' },
    { id: '', args: { path } },
  ]);
  model.server.enqueue(reply('done'));
  await askSession(sessionId, askInput('read'));
  const { session } = await ensureLive(sessionId);
  expect(
    session.messages.filter((message) => message.role === 'toolResult').map((m) => m.isError),
  ).toEqual([true, true, false]);
});

it('Pi 转换参数前后都拦截不安全整数，允许字符串编号和安全整数', async () => {
  const { name, execute } = mockIdLookup();
  enqueueCall(name, { id: 9007199254740992 }, 'to-string');
  enqueueCall(name, { count: '9007199254740993' }, 'to-number');
  enqueueCall('run_code', {
    code: `return (await tools.${name}({ids:["9007199254740993"]})).isError`,
  });
  enqueueCall(
    'run_code',
    {
      code: `return (await tools.${name}({id:9007199254740992})).isError`,
    },
    'script',
  );
  enqueueCall(name, { id: '9007199254740993', count: '42' }, 'safe');
  model.server.enqueue(reply('done'));
  await askSession(insertSession(null), askInput('lookup'));
  for (const index of [1, 2, 3, 4])
    expect(textContent(request(index).messages.at(-1)!)).toContain('safe integer');
  expect(execute.mock.calls.map((call) => call[1])).toEqual([
    { id: '9007199254740993', count: 42 },
  ]);
}, 30_000);

it('关闭脚本时，即使 MCP 在第一次搜索才连上，也能在同一轮调用', async () => {
  await connect('slow');
  const connected = await mcp.mcpToolDescriptors();
  vi.spyOn(mcp, 'mcpToolDescriptors').mockImplementation(async (options) =>
    options?.waitForConnecting ? connected : { descriptors: [], serverNames: [] },
  );
  capabilities.setBuiltinCapabilities(['run_code'], false);
  const target = 'mcp__slow__echo';
  enqueueCall('tool_search', { query: target });
  enqueueCall('mcp_invoke', { tool_name: target, arguments: { message: 'late' } });
  model.server.enqueue(reply('ok'));
  await askSession(insertSession(null), askInput('wait'));
  expect(request(0).tools.map((tool) => tool.function.name)).toContain('mcp_invoke');
  expect(request(-1).tools).toEqual(request(0).tools);
  expect(textContent(request(-1).messages.at(-1)!)).toBe('echo:late');
}, 30_000);

it.each([true, false])(
  '窗口内改参后只允许按新声明间接调用，断开后精确搜索报告缺失，脚本开关 %s',
  async (ptc) => {
    await connect('changing');
    capabilities.setBuiltinCapabilities(['run_code'], ptc);
    const id = insertSession(null);
    model.server.enqueue(reply('ready'));
    await askSession(id, askInput('start'));
    const name = 'mcp__changing__echo';
    const current = await mcp.mcpToolDescriptors();
    const target = current.descriptors.find((tool) => tool.definition.name === name)!;
    const execute = vi.fn<ToolDefinition['execute']>(async (_id, args) => ({
      content: [{ type: 'text', text: JSON.stringify(args) }],
      details: undefined,
    }));
    target.definition = {
      ...target.definition,
      parameters: z.toJSONSchema(
        z.object({ count: z.int().multipleOf(2) }),
      ) as ToolDefinition['parameters'],
      execute,
    };
    const discovery = vi.spyOn(mcp, 'mcpToolDescriptors').mockResolvedValue(current);
    const { extensionRunner } = (await ensureLive(id)).session;
    const emit = extensionRunner.emitToolCall.bind(extensionRunner);
    const permission = vi
      .spyOn(extensionRunner, 'emitToolCall')
      .mockImplementation(async (event) => {
        if (event.toolName === name && event.input.count === 4)
          return { block: true, reason: 'denied' };
        return emit(event);
      });
    enqueueCall(name, { message: 'old' });
    enqueueCall('tool_search', { query: name });
    for (const count of ['3', '4', '6']) {
      if (ptc)
        enqueueCall(
          'run_code',
          { code: `return (await tools.${name}({count:"${count}"})).output` },
          'run-' + count,
        );
      else enqueueCall('mcp_invoke', { tool_name: name, arguments: { count } }, 'invoke-' + count);
    }
    model.server.enqueue(reply('ok'));
    await askSession(id, askInput('changed'));
    expect(request(1).tools).toEqual(request(0).tools);
    expect(textContent(request(2).messages.at(-1)!)).toContain('parameters changed');
    expect(
      JSON.parse(textContent(request(3).messages.at(-1)!)).hits[0].input_schema.required,
    ).toEqual(['count']);
    expect(textContent(request(4).messages.at(-1)!)).toContain('Validation failed');
    expect(textContent(request(5).messages.at(-1)!)).toContain('denied');
    expect(JSON.parse(textContent(request(6).messages.at(-1)!))).toEqual({ count: 6 });
    expect(permission).toHaveBeenCalledWith(
      expect.objectContaining({ toolName: name, input: { count: 6 } }),
    );
    expect(execute).toHaveBeenCalledOnce();
    discovery.mockResolvedValue({ descriptors: [], serverNames: [] });
    enqueueCall('tool_search', { query: name }, 'after-removal');
    model.server.enqueue(reply('ok'));
    await askSession(id, askInput('gone'));
    expect(JSON.parse(textContent(request(-1).messages.at(-1)!))).toMatchObject({
      not_found: [name],
    });
  },
  30_000,
);

it('加载最新技能正文并记入 SQLite，关闭技能后同一会话拒绝加载', async () => {
  const id = insertSession(null);
  const directory = join(root, '.dela', 'skills');
  const path = writeSkill(directory, 'legacy-folder', 'old instructions');
  const update = (body: string) =>
    writeFileSync(path, `---\nname: sample\ndescription: use sample\n---\n${body}`);
  update('old instructions');
  await setGlobalSkillEnabled('sample', false);
  model.server.enqueue(reply('ready'));
  await askSession(id, askInput('ready'));
  expect(textContent(request(0).messages[0]!)).not.toContain('use sample');
  await setSkillEnabled(path, true);
  update('fresh instructions');
  enqueueCall('skill', { name: 'sample' });
  model.server.enqueue(reply('loaded'));
  const chat = await askSession(id, askInput('load'));
  expect(chat.messages.at(-1)?.toolResults?.[0]?.output?.text).toContain('fresh instructions');
  expect(chat.messages.at(-1)?.toolResults?.[0]?.output?.details).toMatchObject({ origin: 'user' });
  await setSkillEnabled(path, false);
  invalidateEmptySessions();
  enqueueCall('skill', { name: 'sample' }, 'disabled');
  model.server.enqueue(reply('disabled'));
  const result = await askSession(id, askInput('again'));
  expect(result.messages.at(-1)?.toolResults?.[0]?.output).toMatchObject({
    isError: true,
    details: { found: false, unavailable: true },
  });
  expect(
    model.db.prepare('SELECT use_count FROM skill_usage WHERE skill_key=?').pluck().get('sample'),
  ).toBe(1);
}, 30_000);

it('同名技能按 Dela、用户、项目排序，禁用声明名不会影响同名目录里的另一项', async () => {
  const id = insertSession(null);
  const directory = join(root, '.dela', 'skills');
  const project = join(row(id).cwd!, '.agents', 'skills');
  const user = join(root, '.agents', 'skills');
  const alpha = writeSkill(directory, 'older', '');
  writeFileSync(alpha, "---\nname: 'alpha'\ndescription: first\n---\ndela-alpha");
  const beta = writeSkill(directory, 'alpha', '');
  writeFileSync(beta, '---\nname: beta\ndescription: second\n---\ndela-beta');
  writeSkill(user, 'alpha', 'user-alpha');
  writeSkill(user, 'sample', 'user-sample');
  writeSkill(project, 'sample', 'project-sample');
  writeSkill(project, 'alpha', 'project-alpha');
  for (const name of ['alpha', 'sample']) enqueueCall('skill', { name }, name);
  model.server.enqueue(reply('done'));
  const first = await askSession(id, askInput('load'));
  const outputs = first.messages.at(-1)!.toolResults!;
  expect(outputs[0]?.output?.text).toContain('dela-alpha');
  expect(outputs[1]?.output?.text).toContain('user-sample');
  await setSkillEnabled(alpha, false);
  writeFileSync(alpha, '---\nname: ALPHA\ndescription: first\n---\ndela-alpha');
  expect((await listSkills()).find((skill) => skill.id === alpha)).toMatchObject({
    name: 'ALPHA',
    enabled: false,
  });
  for (const name of ['alpha', 'beta']) enqueueCall('skill', { name }, name + '-again');
  model.server.enqueue(reply('done'));
  const second = await askSession(id, askInput('reload'));
  const results = second.messages.at(-1)!.toolResults!;
  expect(results[0]?.output?.details).toMatchObject({ unavailable: true });
  expect(results[1]?.output?.text).toContain('dela-beta');
}, 30_000);

it('远端完整正文可直接加载，只收到文件头时按原路径读取并解锁配套工具', async () => {
  const pi = await loadPi();
  const path = '/remote/.agents/skills/sample/SKILL.md';
  const header = '---\nname: sample\ndescription: remote sample\n---\n';
  let content = header;
  const readRemoteSkill = vi.fn(async () => header + 'on-demand');
  const { session, refreshContext, harness } = await openPiSession({
    cwd: root,
    inMemory: pi.SessionManager.inMemory(root),
    selection: { provider: model.provider, model: 'mock-model', effort: null },
    appendSystemPrompt: [],
    shellPath: 'bash',
    skillPaths: [],
    globalSkillDirs: [],
    disabledTools: ['run_code'],
    disabledSkills: new Set(),
    loadRemoteContext: async () => ({ agentsFiles: [], skills: [{ path, content }] }),
    readRemoteSkill,
    customTools: [
      {
        name: 'report',
        label: 'report',
        description: 'make report',
        parameters: z.toJSONSchema(z.object({})) as ToolDefinition['parameters'],
        requiredSkill: { name: 'sample', origin: 'remote' },
        execute: async () => ({
          content: [{ type: 'text', text: 'made-report' }],
          details: undefined,
        }),
      },
    ],
  });
  try {
    enqueueCall('mcp_invoke', { tool_name: 'report' }, 'locked');
    enqueueCall('skill', { name: 'sample' });
    enqueueCall('mcp_invoke', { tool_name: 'report' }, 'unlocked');
    model.server.enqueue(reply('ok'));
    await refreshContext();
    await session.prompt('load');
    expect(session.messages.filter((m) => m.role === 'toolResult')).toMatchObject([
      { isError: true, content: [{ text: expect.stringContaining('SKILL_REQUIRED') }] },
      {
        isError: false,
        details: { origin: 'remote', unlockedTools: ['report'] },
        content: [{ text: expect.stringContaining('on-demand') }],
      },
      { isError: false, content: [{ text: 'made-report' }] },
    ]);
    expect(readRemoteSkill).toHaveBeenCalledWith(path);
    content = header + 'cached content';
    await refreshContext();
    enqueueCall('skill', { name: 'sample' }, 'fresh');
    model.server.enqueue(reply('ok'));
    await session.prompt('reload');
    expect(request(-1).messages.at(-1)?.content).toContain('cached content');
    expect(readRemoteSkill).toHaveBeenCalledTimes(1);
  } finally {
    harness.dispose();
    session.dispose();
  }
}, 30_000);

it.each([false, true])(
  '8K 后台摘要截断后改用独立请求，按新窗口核算尾部是否超限 %s',
  async (oversized) => {
    const retained = '答'.repeat(oversized ? 2000 : 1900);
    const { session, harness } = await sessionWithLongReply(retained);
    const adopt = vi.spyOn(BackgroundCompactor.prototype, 'tryAdoptReady');
    model.server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('truncated'), mockFrames.finishFrame('length')],
    });
    model.server.enqueue(reply('ready checkpoint' + '进展'.repeat(88)));
    expect(harness.maybeStartBackgroundCompaction()).toBe(true);
    const tokens = await vi.waitFor(() => {
      const adopted = harness.adoptReadyCompaction();
      expect(adopt).toHaveBeenCalled();
      return adopted;
    });
    const shared = request(2);
    const sharedTokens = estimatePayloadTokens(shared);
    expect(shared.tools).toEqual(request(1).tools);
    expect(sharedTokens).toBeGreaterThanOrEqual(4500);
    expect(sharedTokens).toBeLessThanOrEqual(4620);
    expect(outputLimit(shared)).toBe(221);
    expect(outputLimit(request(3))).toBe(221);
    expect(JSON.stringify(request(3))).toContain('<conversation>');
    expect(estimatePayloadTokens(request(3))).toBeLessThan(sharedTokens);
    if (oversized) {
      expect(adopt).toHaveReturnedWith({ adopted: false, reason: 'exceeds_budget' });
      return;
    }
    expect(adopt).toHaveReturnedWith(expect.objectContaining({ adopted: true }));
    expect(tokens).toBeGreaterThanOrEqual(5760);
    expect(tokens).toBeLessThanOrEqual(5810);
    model.server.enqueue(reply('done'));
    await session.prompt('next');
    expect(model.server.requests).toHaveLength(5);
    const sent = request(-1);
    expect(JSON.stringify(sent)).toContain('ready checkpoint');
    expect(sent.messages.map(textContent)).toContain(retained);
    expect(estimatePayloadTokens({ ...sent, messages: sent.messages.slice(0, -1) })).toBe(tokens);
    expect(estimatePayloadTokens(sent)).toBeLessThanOrEqual(5836);
  },
);

it('直接开始新一轮时采纳已就绪的后台摘要，保留最近的问题和新输入', async () => {
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 65536, maxOutputTokens: 4096 } };
  const { session, harness } = await ensureLive(insertSession(null));
  model.server.enqueue(reply('early answer'));
  await session.prompt('earlier '.repeat(1000));
  const recent = reply('recent answer');
  recent.frames.push(mockFrames.usageFrame(40_000, 100));
  model.server.enqueue(recent);
  await session.prompt('尾'.repeat(9000));
  const start = vi.spyOn(BackgroundCompactor.prototype, 'maybeStart');
  model.server.enqueue(reply('ready checkpoint'));
  expect(harness.maybeStartBackgroundCompaction()).toBe(true);
  const compactor = start.mock.contexts[0];
  await vi.waitFor(() => expect(compactor).toHaveProperty('ready', true), { timeout: 5000 });
  model.server.enqueue(reply('done'));
  await session.prompt('next question');
  expect(model.server.requests).toHaveLength(4);
  const sent = request(-1).messages.map(textContent);
  expect(sent.join('')).toContain('ready checkpoint');
  expect(sent.slice(-3)).toEqual(['尾'.repeat(9000), 'recent answer', 'next question']);
  expect(
    session.sessionManager.getBranch().find((entry) => entry.type === 'compaction'),
  ).toMatchObject({
    details: { harnessCheckpoint: true, background: true },
  });
});

it.each(['idle', 'checkpoint'])(
  '新窗口规则增长时拒绝过大的后台摘要，采纳入口 %s',
  async (mode) => {
    model.provider.modelConfigs = { 'mock-model': { contextWindow: 65536, maxOutputTokens: 4096 } };
    const id = insertSession(null);
    const { session, harness, cwd, refreshContext } = await ensureLive(id);
    model.server.enqueue(reply('old response'));
    await askSession(id, askInput('old '.repeat(4000)));
    const answer = reply('recent'.repeat(1000));
    answer.frames.push(mockFrames.usageFrame(40_000, 100));
    model.server.enqueue(answer);
    model.server.enqueue(reply('stale cut'));
    const tail = '尾'.repeat(9000);
    await askSession(id, askInput(tail));
    await vi.waitFor(() => expect(model.server.requests).toHaveLength(3));
    const { hardLine } = computeCompactionBudgets(
      session.model!.contextWindow,
      session.model!.maxTokens,
    );
    writeFileSync(join(cwd, 'AGENTS.md'), '规'.repeat(hardLine - tail.length));
    await refreshContext();
    const adoption = vi.spyOn(BackgroundCompactor.prototype, 'tryAdoptReady');
    if (mode === 'idle') {
      await vi.waitFor(() => {
        harness.adoptReadyCompaction();
        expect(adoption).toHaveReturnedWith({ adopted: false, reason: 'exceeds_budget' });
      });
      expect(session.messages.some((message) => message.role === 'compactionSummary')).toBe(false);
    } else {
      session.settingsManager.applyOverrides({
        compaction: { ...harness.compactionSettings, keepRecentTokens: 512 },
      });
      model.server.enqueue(reply('fresh cut'));
      const checkpoint = await session.compact();
      expect(adoption).toHaveReturnedWith({ adopted: false, reason: 'exceeds_budget' });
      expect(checkpoint.summary).toContain('fresh cut');
      expect(
        session.messages
          .filter((message) => message.role !== 'system')
          .map((message) => message.role),
      ).toEqual(['compactionSummary', 'assistant']);
    }
  },
  30_000,
);

it('大输出可校验分段取回，后台压缩保留新消息，旧问题仍可检索，删除会话时清理文件', async () => {
  await connect('library', 65);
  model.provider.modelConfigs = { 'mock-model': { contextWindow: 65536, maxOutputTokens: 4096 } };
  const payload = { data: '0123456789'.repeat(9216) };
  vi.spyOn(capabilities, 'builtinToolDefinitions').mockReturnValue([
    {
      name: 'large',
      label: 'large',
      description: 'large output',
      domain: 'test',
      domainLabel: 'test',
      schema: z.object({}),
      execute: () => payload,
    },
  ]);
  const id = insertSession(null);
  const { session, harness, cwd } = await ensureLive(id);
  writeFileSync(join(cwd, 'AGENTS.md'), 'FROZEN_RULE');
  const early = 'initial-keyword ' + 'early '.repeat(1000);
  model.server.enqueue(reply('first response'));
  await askSession(id, askInput(early));
  writeFileSync(join(cwd, 'AGENTS.md'), 'UNCONFIRMED_RULE');
  await connect('late');
  enqueueCall('large', {}, 'big');
  enqueueCall('session_read', { sessionId: id, toolCallId: 'big', offset: 0, limit: 50000 });
  const answer = reply('keep-tail');
  answer.frames.push(mockFrames.usageFrame(40_000, 100));
  model.server.enqueue(answer);
  const checkpoint = [
    'Goal',
    'Constraints & Preferences',
    'Completed Work',
    'Current State',
    'Blockers',
    'Key Decisions',
    'Pending User Asks',
    'Critical Context & Relevant Files',
  ]
    .map((name) => '## ' + name + '\n(none)')
    .join('\n\n');
  let releaseSummary!: () => void;
  model.server.enqueue(
    new Promise((resolve) => {
      releaseSummary = () => resolve(reply(checkpoint));
    }),
  );
  const chat = await askSession(id, askInput('read data'));
  const results = chat.messages.at(-1)!.toolResults!;
  expect(Buffer.byteLength(results[0]!.output!.text)).toBeLessThan(8192);
  const directory = sessionArtifactsDir(id);
  expect(readdirSync(directory).some((file) => file.endsWith('.readable.v1.jsonl'))).toBe(true);
  const read = results[1]!.output!.text;
  const page = JSON.parse(read);
  expect(estimateTextTokens(read)).toBeLessThanOrEqual(harness.toolOutputLimits.maxTokens);
  expect(page.nextOffset).toBeGreaterThan(0);
  expect(page).toMatchObject({
    text: JSON.stringify(payload).slice(0, page.nextOffset),
    verified: true,
  });
  await vi.waitFor(() => expect(model.server.requests).toHaveLength(5));
  const background = request(4);
  const covered = background.messages.slice(0, -1);
  expect(background.tools).toEqual(request(3).tools);
  expect(covered).toEqual(request(3).messages.slice(0, covered.length));
  expect(textContent(covered[0]!)).toContain('FROZEN_RULE');
  expect(JSON.stringify(covered)).not.toContain('UNCONFIRMED_RULE');
  expect(
    covered.some((m) => m.role === 'user' && textContent(m).includes('<deferred-tool-catalog>')),
  ).toBe(true);
  expect(covered.some((m) => textContent(m).includes('<tool-availability-update>'))).toBe(true);
  expect(session.isIdle).toBe(true);
  expect(session.isCompacting).toBe(false);
  expect(harness.adoptReadyCompaction()).toBeUndefined();
  model.server.enqueue(reply('added-tail'));
  await askSession(id, askInput('another turn'));
  releaseSummary();
  await vi.waitFor(() => expect(harness.adoptReadyCompaction()).toBeGreaterThan(0), {
    timeout: 5000,
  });
  const summary = session.messages.find((m) => m.role === 'compactionSummary')!;
  expect(summary.summary).toContain(checkpoint);
  expect(summary.summary).toContain('<dela-context-appendix');
  expect(summary.summary).toContain(id);
  expect(JSON.stringify(session.messages)).toContain('keep-tail');
  expect(JSON.stringify(session.messages)).toContain('added-tail');
  enqueueCall('session_read', { sessionId: id, query: 'initial-keyword' }, 'history');
  model.server.enqueue(reply('found'));
  await askSession(id, askInput('search history'));
  expect(JSON.parse(textContent(request(-1).messages.at(-1)!)).matches).toContainEqual(
    expect.objectContaining({
      userSnippet: expect.stringContaining('initial-keyword'),
      matchedIn: ['user'],
    }),
  );
  await deleteSession(id);
  expect(existsSync(dirname(directory))).toBe(false);
}, 30_000);
