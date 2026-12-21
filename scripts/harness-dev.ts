import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { closeDatabase, getDatabase, openDatabase } from '../src/app/main/database';
import { writeLlmProvider } from '../src/core/agent/llm-config';
import { agentProtocol } from '../src/core/agent/protocol';
import { shutdownSessions } from '../src/core/agent/session/run';
import { preloadPi } from '../src/core/agent/session/store';
import { addMcpServer, listMcpServers, removeMcpServer } from '../src/core/capabilities/mcp';
import { setBuiltinCapabilities } from '../src/core/capabilities/tools';
import { provideHostPorts } from '../src/core/ports';
import { createToolLog, exportToolLog, readToolStats } from '../src/core/harness/tool-log';
import {
  AGENT_PROTOCOL_VERSION,
  agentContract,
  chatStreamEventSchema,
  runEventSchema,
  workspaceChatSchema,
  type WorkspaceChat,
} from '../src/core/protocol/agent';
import { notes, prompts, startHarnessModel } from './harness-model';

const [phase, root = '', logDir = '', ...args] = process.argv.slice(2);
const demo = phase !== '--interactive';

function stats() {
  const rows = readToolStats(logDir);
  if (!rows.length) console.log('还没有工具调用记录。');
  for (const row of rows) {
    console.log(
      row.scope === 'child' ? '子调用' : '主调用',
      row.tool,
      `${row.calls} 次 · P50/P95 ${row.p50Ms}/${row.p95Ms} ms · 失败 ${row.failures} · 取消 ${row.cancelled}`,
      `· 权限允许/拒绝/未知 ${row.allowed}/${row.denied}/${row.permissionUnknown}`,
      Object.entries(row.errorCodes)
        .map(([code, count]) => `${code} × ${count}`)
        .join(' '),
    );
  }
  return rows;
}

function exportLogs() {
  const exported = exportToolLog(logDir, resolve('.tools/harness/exports'));
  console.log(
    '已导出',
    exported.count,
    '条工具调用',
    relative(process.cwd(), exported.json),
    relative(process.cwd(), exported.csv),
  );
  return exported.count;
}

function unavailable(): never {
  throw new Error('独立调试不支持桌面操作或外部网络');
}

async function removeTools() {
  for (const server of listMcpServers()) await removeMcpServer(server.id);
}

async function connectTools() {
  if (listMcpServers().length) return;
  const servers = await addMcpServer({
    name: 'demo',
    transport: 'stdio',
    command: process.execPath,
    args: [resolve('src/core/capabilities/test/echo-server.ts')],
    env: { DELA_TEST_TOOL_COUNT: '67' },
  });
  assert.equal(servers[0]?.status, 'connected');
}

function tools(chat: WorkspaceChat) {
  return chat.messages.flatMap((message) => message.toolResults ?? []);
}

async function main() {
  assert(root && logDir && !process.versions.electron);
  if (args.includes('--stats') || args.includes('--export')) {
    stats();
    if (args.includes('--export')) exportLogs();
    return;
  }
  const record = createToolLog(logDir);
  const server = await startHarnessModel();
  let status = '';
  let cancelOnStream = false;
  let streamed = false;
  provideHostPorts({
    offlineModelCatalog: true,
    recordTool(event) {
      record(event);
      console.log(
        event.parentToolCallId ? '    ↳' : '  ·',
        event.toolName,
        event.status,
        Math.round(event.durationMs),
        'ms',
        '权限',
        event.permission,
        event.errorCode ?? '',
      );
    },
    paths: {
      userData: () => root,
      home: () => join(root, 'home'),
      storage: () => root,
      temp: () => root,
      documents: () => root,
      bundled: (name) => (name === 'node-modules' ? resolve('node_modules') : join(root, name)),
      setStorage: unavailable,
      bash: () => 'bash',
    },
    database: getDatabase,
    projects: { find: () => null, local: () => [], remoteOf: () => null },
    workspaceClient: () => null,
    secrets: { read: () => null, write: unavailable, remove: unavailable },
    notifier: { notifyRunFinished() {}, show: unavailable },
    imageCodec: { previewDataUrl: () => null },
    desktop: {
      pickFiles: unavailable,
      pickSavePath: unavailable,
      reveal: unavailable,
      open: unavailable,
      trash: unavailable,
      sendToWindows: unavailable,
    },
    network: { fetch: unavailable },
    broadcaster: {
      subscribe: unavailable,
      send(channel, data) {
        if (channel === 'agent:run-event') status = runEventSchema.parse(data).status;
        if (channel !== 'agent:session-stream') return;
        const { sessionId, message } = chatStreamEventSchema.parse(data);
        streamed = true;
        if (cancelOnStream && message.content) {
          cancelOnStream = false;
          agentProtocol.call('cancel-run', { sessionId });
        }
      },
    },
  });
  try {
    openDatabase([]);
    writeLlmProvider({
      id: 'demo',
      name: 'Harness Mock',
      baseUrl: server.baseUrl,
      apiKey: 'local-only',
      models: ['mock-model'],
      piProvider: null,
      enabled: true,
    });
    server.onRequest(() => console.log('  model · mock-model · 请求', server.requests.length));
    await preloadPi();
    const version = { protocolVersion: AGENT_PROTOCOL_VERSION };
    assert.deepEqual(agentProtocol.call('handshake', version), version);
    const saved = agentContract.procedures['list-sessions'].output.parse(
      agentProtocol.call('list-sessions', { projectId: null }),
    );
    const reopen = phase === '--reopen' || args.includes('--resume');
    if (reopen) assert(saved.length, '找不到可继续的调试会话');
    const chat = workspaceChatSchema.parse(
      reopen
        ? agentProtocol.call('open-session', { sessionId: saved[0]?.id })
        : agentProtocol.call('create-session', { projectId: null }),
    );
    const { sessionId, cwd } = chat;
    assert(sessionId && cwd && cwd === join(root, 'chat-sessions', sessionId));
    const note = join(cwd, 'note.txt');
    if (!reopen && !existsSync(note)) writeFileSync(note, notes[0], { flag: 'wx' });
    console.log('Dela Harness · Node · 本机模拟模型', sessionId, '历史消息', chat.messages.length);

    async function ask(text: string) {
      status = '';
      cancelOnStream = text === prompts.slow;
      const response = workspaceChatSchema.parse(
        await agentProtocol.call('ask', {
          sessionId,
          text,
          attachments: [],
          context: [],
          comments: [],
        }),
      );
      const answer = response.messages.at(-1)?.content ?? '';
      console.log('  ←', status, answer);
      if (demo) assert.equal(status, text === prompts.slow ? 'stopped' : 'completed');
      return response;
    }

    if (demo) {
      await verify(phase === '--reopen', chat, note, ask);
      assert(streamed, '应收到会话流事件');
      if (phase === '--reopen') {
        const rows = stats();
        const edits = rows.find((item) => item.tool === 'edit');
        assert.equal(edits?.denied, 2);
        assert.equal(edits?.allowed, 2);
        assert.equal(
          rows.filter((item) => item.scope === 'child').reduce((sum, item) => sum + item.calls, 0),
          2,
        );
        assert.equal(
          exportLogs(),
          rows.reduce((sum, item) => sum + item.calls, 0),
        );
        console.log('Harness 验证完成 · 已重开会话、恢复子调用、撤销工具、取消并继续');
      }
    } else {
      await interact(ask, sessionId);
    }
  } finally {
    await shutdownSessions(3000);
    await removeTools();
    closeDatabase();
    await server.close();
  }
}

type Ask = (text: string) => Promise<WorkspaceChat>;

async function verify(reopen: boolean, chat: WorkspaceChat, note: string, ask: Ask) {
  const target = 'mcp__demo__lookup_0';
  if (reopen) {
    const saved = tools(chat);
    for (const name of ['run_code', 'mcp_invoke']) {
      assert(
        saved.some((item) => item.name === name && item.children?.some((c) => c.name === target)),
      );
    }
    assert((await ask(prompts.recall)).messages.at(-1)?.content.includes(notes[1]));
  }
  const changed = await ask(reopen ? prompts.editAgain : prompts.edit);
  const edits = tools(changed).slice(-3);
  assert.deepEqual(
    edits.map((tool) => tool.name),
    ['edit', 'read', 'edit'],
  );
  assert.equal(edits[0]?.output?.isError, true);
  assert(!edits[2]?.output?.isError);
  assert.equal(readFileSync(note, 'utf8'), notes[reopen ? 2 : 1]);
  if (reopen) {
    await ask(prompts.slow);
    assert((await ask(prompts.resume)).messages.at(-1)?.content.includes('已恢复'));
    return;
  }
  await connectTools();
  for (const ptc of [true, false]) {
    setBuiltinCapabilities(['run_code'], ptc);
    const result = await ask(ptc ? prompts.tools : prompts.direct);
    const calls = tools(result);
    assert.equal(calls.at(-2)?.name, 'tool_search');
    const last = calls.at(-1);
    assert.equal(last?.name, ptc ? 'run_code' : 'mcp_invoke');
    assert.equal(last?.children?.[0]?.name, target);
    assert(last?.output?.text.includes('number:7'));
  }
  await removeTools();
  const revoked = tools(await ask(prompts.revoked)).at(-1);
  assert.equal(revoked?.name, 'mcp_invoke');
  assert.equal(revoked?.output?.isError, true);
  assert(!revoked?.children?.length);
}

async function interact(ask: Ask, sessionId: string) {
  console.log(
    '输入 /edit /recall /editAgain /tools /direct /revoked /slow /resume /stats /export 或 /exit',
  );
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  let busy = false;
  terminal.on('SIGINT', () => {
    if (busy) agentProtocol.call('cancel-run', { sessionId });
    else terminal.close();
  });
  try {
    if (terminal.terminal) terminal.prompt();
    for await (const line of terminal) {
      if (line === '/exit') break;
      if (line === '/stats' || line === '/export') {
        if (line === '/stats') stats();
        else exportLogs();
        if (terminal.terminal) terminal.prompt();
        continue;
      }
      const text = Object.entries(prompts).find(([key]) => line === '/' + key)?.[1] ?? line;
      if (text === prompts.tools || text === prompts.direct) {
        await connectTools();
        setBuiltinCapabilities(['run_code'], text === prompts.tools);
      }
      if (text === prompts.revoked) {
        setBuiltinCapabilities(['run_code'], false);
        await removeTools();
      }
      if (text.trim()) {
        busy = true;
        await ask(text);
        busy = false;
      }
      if (terminal.terminal) terminal.prompt();
    }
  } finally {
    terminal.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : '调试会话失败';
  console.error(message.replaceAll(root, '<profile>').replaceAll(process.cwd(), '<repo>'));
  process.exitCode = 1;
});
