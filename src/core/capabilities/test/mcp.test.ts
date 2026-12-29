// 用本地 echo 服务器（stdio JSON-RPC）与环回 HTTP 服务器走真实的 ~/.dela/mcp.json。
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    getPassword() {
      return Buffer.alloc(32, 1).toString('base64');
    }
  },
}));
import {
  addMcpServer,
  cancelMcpSignIn,
  listMcpServers,
  mcpExtension,
  mcpServerPatchSchema,
  mcpTools,
  refreshMcpServer,
  removeMcpServer,
  resetMcpConnections,
  signInMcpServer,
  signOutMcpServer,
  updateMcpServer,
} from '../mcp';
import { configFilePath, updateConfigFile } from '../../config-files';
import { McpClient, type Tool } from '@earendil-works/pi-mcp';
import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { loadPi, openPiSession } from '../../agent/pi';
import { reply, startMockModel, toolCall } from '../../test/mock-model';
import { provideTestHostPorts } from '../../test/host-mock';
import { hostPorts } from '../../ports';

const echoServer = fileURLToPath(new URL('./echo-server.ts', import.meta.url));
const echoConfig = {
  name: 'echo-srv',
  transport: 'stdio' as const,
  command: process.execPath,
  args: [echoServer],
  env: {},
};
const storedConfigs = () =>
  JSON.parse(readFileSync(configFilePath('mcp.json'), 'utf8')).mcpServers as Record<
    string,
    Record<string, unknown>
  >;

async function until(assertion: () => void, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      assertion();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

beforeAll(() => {
  state.root = mkdtempSync(join(tmpdir(), 'dela-mcp-'));
  provideTestHostPorts({ paths: { userData: () => state.root, home: () => state.root } });
});

afterAll(() => {
  rmSync(state.root, { recursive: true, force: true });
});

beforeEach(async () => {
  for (const view of listMcpServers()) await removeMcpServer(view.id);
});

function call(tool: ToolDefinition, args: Record<string, unknown> = {}, signal?: AbortSignal) {
  return tool.execute('test', args, signal, undefined, undefined as never);
}

// 快服务场景保留真实握手，暂停计时以免子进程启动耗时占满发现窗口。
async function withFastDiscovery<T>(run: () => Promise<T>) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    return await run();
  } finally {
    vi.useRealTimers();
  }
}

describe('MCP 连接与工具发现', () => {
  it('仅查看过设置的本地 MCP 不会在修改代理时被启动', async () => {
    updateConfigFile('mcp.json', (file) => {
      file.mcpServers = { idle: { command: echoConfig.command, args: echoConfig.args } };
    });
    expect(listMcpServers()[0]?.status).toBe('disconnected');
    resetMcpConnections();
    await Promise.resolve();
    expect(listMcpServers()[0]?.status).toBe('disconnected');
  });

  it('切换代理后停止使用旧连接，本地 MCP 重新读取环境', async () => {
    const proxy = vi.spyOn(hostPorts().network, 'proxyEnv');
    const setup = 'process.env.DELA_TOOL_NAME = process.env.HTTPS_PROXY ? "via_proxy" : "direct"';
    try {
      proxy.mockResolvedValue({ HTTPS_PROXY: 'http://127.0.0.1:7890' });
      await addMcpServer({
        ...echoConfig,
        args: ['--import', 'data:text/javascript,' + encodeURIComponent(setup), echoServer],
      });
      const first = (await mcpTools()).find((tool) => tool.name.endsWith('__via_proxy'))!;
      expect(first).toBeDefined();
      proxy.mockResolvedValue({});
      resetMcpConnections();
      await expect(call(first)).rejects.toThrow('unavailable');
      const tools = await withFastDiscovery(() => mcpTools());
      expect(tools.some((tool) => tool.name.endsWith('__direct'))).toBe(true);
    } finally {
      proxy.mockRestore();
    }
  });

  it('MCP 按需搜索，程序拿到原始结果，模型只看到选中的内容，停用后不能再调用', async () => {
    updateConfigFile('mcp.json', (file) => {
      file.mcpServers = { cold: { command: echoConfig.command, args: echoConfig.args } };
    });
    const { server, provider, db } = await startMockModel();
    const pi = await loadPi();
    const { session } = await withFastDiscovery(() =>
      openPiSession({
        cwd: state.root,
        inMemory: pi.SessionManager.inMemory(state.root),
        selection: { provider, model: 'mock-model', effort: null },
        appendSystemPrompt: [],
        customTools: [],
        shellPath: 'bash',
        skillPaths: [],
        globalSkillDirs: [],
        disabledSkills: new Set(),
        disabledTools: [],
      }),
    );
    try {
      const name = 'mcp__cold__echo';
      server.enqueue(toolCall('tool_search', { server: 'cold', query: 'echo' }));
      server.enqueue(
        toolCall('run_code', {
          code: `
        const result = await tools.${name}({message:'首次'});
        store('test', result.content[0].text);
        return result.content[0].text.length;`,
        }),
      );
      server.enqueue(toolCall('run_code', { code: "return load('test').slice(0,4)" }));
      server.enqueue(reply('完成'));
      await session.prompt('回显');
      const advertised = (body: unknown) =>
        (body as { tools: { function: { name: string } }[] }).tools.map(
          ({ function: fn }) => fn.name,
        );
      expect(JSON.stringify(server.requests[0]!.body)).not.toContain(name);
      expect(JSON.stringify(server.requests[1]!.body)).toContain(`tools.${name}`);
      const results = session.messages.filter((m) => m.role === 'toolResult');
      expect(results[1]).toMatchObject({
        isError: false,
        nestedCalls: { calls: [{ name, status: 'ok' }] },
      });
      expect(JSON.stringify(results[2]!.content)).toContain('echo');
      expect(JSON.stringify(server.requests)).not.toContain('echo:首次');
      await updateMcpServer('cold', { enabled: false });
      server.enqueue(toolCall('tool_search', { server: 'cold' }));
      server.enqueue(
        toolCall('run_code', { code: `return await tools.${name}({message:'again'})` }),
      );
      server.enqueue(reply('完成'));
      await session.prompt('继续');
      expect(session.messages.filter((m) => m.role === 'toolResult').at(-2)).toMatchObject({
        isError: false,
        content: [{ type: 'text', text: JSON.stringify({ results: [] }) }],
      });
      expect(session.messages.findLast((m) => m.role === 'toolResult')).toMatchObject({
        isError: true,
      });
      for (const request of server.requests) {
        expect(advertised(request.body).sort()).toEqual(['read_skills', 'run_code', 'tool_search']);
      }
    } finally {
      session.dispose();
      await server.close();
      db.close();
    }
  }, 20000);

  it('慢服务只在加载时短暂等待，完成后下一轮补注册且不重复注册', async () => {
    let finishDiscovery!: (tools: Tool[]) => void;
    const discovery = new Promise<Tool[]>((resolve) => {
      finishDiscovery = resolve;
    });
    const list = vi.spyOn(McpClient.prototype, 'listTools').mockReturnValueOnce(discovery);
    const connecting = addMcpServer(echoConfig);
    const registerTool = vi.fn();
    const on = vi.fn();
    try {
      await vi.waitFor(() => expect(list).toHaveBeenCalledOnce(), { timeout: 5000 });
      vi.useFakeTimers();
      const loading = mcpExtension({ registerTool, on } as unknown as ExtensionAPI);
      await vi.advanceTimersByTimeAsync(1000);
      await loading;
      const beforePrompt = on.mock.calls.find(([event]) => event === 'before_agent_start')![1];
      await beforePrompt();
      expect(registerTool).not.toHaveBeenCalled();
      finishDiscovery([{ name: 'echo', inputSchema: {} }]);
      await connecting;
      await beforePrompt();
      await beforePrompt();
      expect(registerTool).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ name: 'mcp__echo_srv__echo' }),
      );
    } finally {
      vi.useRealTimers();
      finishDiscovery([]);
      list.mockRestore();
      await connecting;
    }
  }, 15000);

  it('add 即连接：connected 视图、工具计数与命名空间定义', async () => {
    const views = await addMcpServer(echoConfig);
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({
      name: 'echo-srv',
      enabled: true,
      status: 'connected',
      toolCount: 3,
      tools: [
        { name: 'echo', description: '回显消息' },
        { name: 'fail', description: '返回 isError 结果' },
        { name: 'die', description: '应答后退出进程' },
      ],
      error: null,
    });
    const definitions = await mcpTools();
    expect(definitions.map(({ name }) => name).sort()).toEqual([
      'mcp__echo_srv__die',
      'mcp__echo_srv__echo',
      'mcp__echo_srv__fail',
    ]);
    const echo = definitions.find(({ name }) => name === 'mcp__echo_srv__echo')!;
    expect(echo.description).toContain('[MCP echo-srv]');
    expect(echo.parameters).toMatchObject({ type: 'object' });
  }, 20000);

  it('文本和结构化数据分开返回，服务器 isError 仍是失败结果', async () => {
    await addMcpServer(echoConfig);
    const [echo, fail] = await mcpTools();
    await expect(call(echo!, { message: '你好' })).resolves.toMatchObject({
      content: [{ type: 'text', text: 'echo:你好' }],
      structuredContent: { structuredContent: { echoed: true } },
    });
    await expect(call(fail!)).resolves.toMatchObject({
      isError: true,
      content: [{ type: 'text', text: '服务器内部失败' }],
    });
  }, 20000);

  it('沿用 Pi 的图文顺序、纯结构化回退与长文本截断，传递取消信号', async () => {
    await addMcpServer(echoConfig);
    const [echo] = await mcpTools();
    const signal = new AbortController().signal;
    const content = [
      { type: 'text' as const, text: '前' },
      { type: 'image' as const, mimeType: 'image/png', data: 'eA==' },
      { type: 'text' as const, text: '后' },
    ];
    const invoke = vi
      .spyOn(McpClient.prototype, 'callTool')
      .mockResolvedValueOnce({ content, _meta: { private: true } })
      .mockResolvedValueOnce({ content: [], structuredContent: { n: 42 } })
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: `开头${'长'.repeat(20_000)}末尾` }],
      });
    try {
      const mixed = await call(echo!, {}, signal);
      expect(invoke).toHaveBeenCalledWith('echo', {}, expect.objectContaining({ signal }));
      expect(mixed.content).toEqual(content);
      expect(mixed.structuredContent).not.toHaveProperty('_meta');
      const json = (await call(echo!)).content;
      expect(json).toHaveLength(1);
      expect(JSON.parse(json[0]!.type === 'text' ? json[0]!.text : '')).toEqual({ n: 42 });
      const [truncated] = (await call(echo!)).content;
      expect(truncated).toMatchObject({ text: expect.stringMatching(/开头.*truncated.*末尾/s) });
      expect(JSON.stringify(truncated).length).toBeLessThan(10_000);
    } finally {
      invoke.mockRestore();
    }
  }, 20000);

  it('服务器进程退出：断连标 error、工具集清空，refresh 恢复', async () => {
    const [view] = await addMcpServer(echoConfig);
    const [echo, , die] = await mcpTools();
    await call(die!);
    await until(() => {
      const current = listMcpServers().find((item) => item.id === view!.id)!;
      expect(current).toMatchObject({ status: 'error', toolCount: null });
      expect(current.error).toContain('连接已断开');
    });
    expect(await mcpTools()).toHaveLength(0);
    await expect(call(echo!)).rejects.toThrow('echo-srv');
    const refreshed = await refreshMcpServer(view!.id);
    expect(refreshed[0]).toMatchObject({ status: 'connected', toolCount: 3, error: null });
    await expect(call(echo!)).rejects.toThrow('echo-srv');
  }, 20000);

  it('两个会话共用发现结果，工具名归一化后重名也能调用各自的原名', async () => {
    const { command, args } = echoConfig;
    updateConfigFile('mcp.json', (file) => {
      file.mcpServers = {
        'a-b': { command, args, env: { DELA_TOOL_NAME: 'say-hi' } },
        a_b: { command, args, env: { DELA_TOOL_NAME: 'say_hi' } },
      };
    });
    const [tools, other] = await withFastDiscovery(() => Promise.all([mcpTools(), mcpTools()]));
    expect(other[0]).toBe(tools[0]);
    expect(new Set(tools.map(({ name }) => name)).size).toBe(6);
    const echoes = tools.filter(({ name }) => name.startsWith('mcp__a_b__say_hi'));
    expect(echoes).toHaveLength(2);
    expect(echoes.map(({ name }) => name)).not.toContain('mcp__a_b__say_hi');
    for (const tool of echoes)
      await expect(call(tool, { message: '你好' })).resolves.toMatchObject({
        content: [{ type: 'text', text: 'echo:你好' }],
      });
    await removeMcpServer('a-b');
    await expect(call(echoes[0]!)).rejects.toThrow('a-b');
    await expect(call(echoes[1]!, { message: '继续' })).resolves.toMatchObject({
      content: [{ type: 'text', text: 'echo:继续' }],
    });
    updateConfigFile('mcp.json', (file) => {
      file.mcpServers = { a_b: { command, args, env: { DELA_TOOL_NAME: 'changed' } } };
    });
    await expect(call(echoes[1]!)).rejects.toThrow('a_b');
    const updated = await withFastDiscovery(mcpTools);
    expect(updated.map(({ name }) => name)).toContain('mcp__a_b__changed');
  }, 30000);
});

describe('MCP 配置管理与持久化', () => {
  it('update 禁用即断开、重新启用重连；配置持久化于 mcp.json', async () => {
    const [created] = await addMcpServer(echoConfig);
    const [echo] = await mcpTools();
    expect(Object.keys(storedConfigs())).toEqual(['echo-srv']);
    expect(storedConfigs()['echo-srv']).not.toHaveProperty('disabled');
    const disabled = await updateMcpServer(
      created!.id,
      mcpServerPatchSchema.parse({ enabled: false }),
    );
    expect(disabled[0]).toMatchObject({ enabled: false, status: 'disconnected', toolCount: null });
    expect(storedConfigs()['echo-srv']).toMatchObject({
      args: [echoServer],
      env: {},
      disabled: true,
    });
    expect(await mcpTools()).toHaveLength(0);
    await expect(call(echo!)).rejects.toThrow('echo-srv');
    const enabled = await updateMcpServer(created!.id, { enabled: true });
    expect(enabled[0]).toMatchObject({ status: 'connected', toolCount: 3 });
  }, 30000);

  it('读入手写的服务器；改名时保留 Dela 不认识的字段', async () => {
    writeFileSync(
      configFilePath('mcp.json'),
      JSON.stringify({
        mcpServers: {
          hand: { command: echoConfig.command, args: echoConfig.args, owner: 'magpie' },
        },
      }),
    );
    expect(listMcpServers()).toMatchObject([{ id: 'hand', name: 'hand', transport: 'stdio' }]);
    await updateMcpServer('hand', mcpServerPatchSchema.parse({ name: 'renamed', enabled: false }));
    expect(storedConfigs()).toEqual({
      renamed: {
        owner: 'magpie',
        command: echoConfig.command,
        args: echoConfig.args,
        env: {},
        disabled: true,
      },
    });
  }, 30000);
});

describe('Streamable HTTP', () => {
  let origin = '';
  let challenge = '';
  const grants: string[] = [];
  const sentTokens: (string | undefined)[] = [];
  let rejectCalls = false;
  const server = createServer((request, response) => {
    const json = (data: object) =>
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    if (request.url === '/.well-known/oauth-protected-resource/mcp') {
      json({ resource: url, authorization_servers: [origin] });
      return;
    }
    if (request.url === '/.well-known/oauth-authorization-server') {
      json({
        issuer: origin,
        authorization_endpoint: origin + '/authorize',
        token_endpoint: origin + '/token',
        registration_endpoint: origin + '/register',
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
      return;
    }
    if (request.url === '/register' || request.url === '/token') {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        if (request.url === '/register') {
          json({ ...JSON.parse(body), client_id: 'dela-test' });
          return;
        }
        const params = new URLSearchParams(body);
        const grant = params.get('grant_type')!;
        grants.push(grant);
        if (
          grant === 'authorization_code' &&
          params.get('code') === 'test-code' &&
          createHash('sha256')
            .update(params.get('code_verifier') ?? '')
            .digest('base64url') === challenge
        ) {
          json({ access_token: 'old-token', refresh_token: 'test-refresh', token_type: 'Bearer' });
        } else if (grant === 'refresh_token' && params.get('refresh_token') === 'test-refresh') {
          json({ access_token: 'fresh-token', token_type: 'Bearer' });
        } else json({ error: 'invalid_grant' });
      });
      return;
    }
    sentTokens.push(request.headers.authorization);
    if (request.url === '/redirect') {
      response.writeHead(307, { location: '/mcp' }).end();
      return;
    }
    if (
      rejectCalls ||
      !['Bearer t', 'Bearer fresh-token'].includes(request.headers.authorization ?? '')
    ) {
      response
        .writeHead(401, {
          'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="data:read_write"`,
        })
        .end();
      return;
    }
    if (request.method !== 'POST') {
      response.writeHead(405).end();
      return;
    }
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const message = JSON.parse(body) as {
        id?: number;
        method: string;
        params?: { arguments?: { message?: string } };
      };
      if (message.id === undefined) {
        response.writeHead(202).end();
        return;
      }
      const result =
        message.method === 'initialize'
          ? {
              protocolVersion: '2025-11-25',
              capabilities: { tools: {} },
              serverInfo: { name: 'h', version: '1' },
            }
          : message.method === 'tools/list'
            ? { tools: [{ name: 'echo', inputSchema: { type: 'object', properties: {} } }] }
            : {
                content: [
                  { type: 'text', text: `http:${message.params?.arguments?.message ?? ''}` },
                ],
              };
      response
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
    });
  });
  let url = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    url = origin + '/mcp';
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  async function authorize(address: string) {
    const auth = new URL(address);
    expect(auth.origin).toBe(origin);
    expect(auth.searchParams.get('scope')).toBe('data:read_write');
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
    challenge = auth.searchParams.get('code_challenge')!;
    const redirect = new URL(auth.searchParams.get('redirect_uri')!);
    expect(redirect.hostname).toBe('127.0.0.1');
    redirect.searchParams.set('code', 'test-code');
    redirect.searchParams.set('state', 'unrelated');
    expect((await fetch(redirect)).status).toBe(400);
    redirect.searchParams.set('state', auth.searchParams.get('state')!);
    expect((await fetch(redirect)).ok).toBe(true);
  }

  it('手动授权、续期、重连和退出；令牌不进配置、界面和明文文件', async () => {
    grants.length = 0;
    const [first] = await addMcpServer({ name: 'remote', transport: 'http', url, headers: {} });
    expect(first).toMatchObject({ status: 'needs-auth', hasLogin: false });
    const [view] = await signInMcpServer('remote', authorize);
    expect(view).toMatchObject({ status: 'connected', hasLogin: true, toolCount: 1 });
    expect(grants).toEqual(['authorization_code', 'refresh_token']);
    const secret = readdirSync(state.root).find((name) => name.endsWith('.secret'))!;
    expect(readFileSync(join(state.root, secret)).includes('fresh-token')).toBe(false);
    expect(JSON.stringify([storedConfigs(), view])).not.toContain('fresh-token');
    expect((await refreshMcpServer('remote'))[0]?.status).toBe('connected');
    const [tool] = await mcpTools();
    expect((await signOutMcpServer('remote'))[0]).toMatchObject({
      status: 'needs-auth',
      hasLogin: false,
    });
    await expect(call(tool!)).rejects.toThrow('remote');
    expect(readdirSync(state.root)).not.toContain(secret);
  });

  it('取消后关闭回调并允许重试；同名服务器换地址不沿用授权', async () => {
    await addMcpServer({ name: 'remote', transport: 'http', url, headers: {} });
    let callback = '';
    const cancelled = await signInMcpServer('remote', async (address) => {
      callback = new URL(address).searchParams.get('redirect_uri')!;
      expect(listMcpServers()[0]?.status).toBe('authorizing');
      cancelMcpSignIn('remote');
    });
    expect(callback).toMatch(/^http:\/\/127\.0\.0\.1:/);
    await expect(fetch(callback)).rejects.toThrow();
    expect(cancelled[0]).toMatchObject({ status: 'needs-auth', hasLogin: false });
    expect((await signInMcpServer('remote', authorize))[0]?.status).toBe('connected');
    sentTokens.length = 0;
    updateConfigFile('mcp.json', (file) => {
      file.mcpServers = { remote: { url: origin + '/other' } };
    });
    expect((await refreshMcpServer('remote'))[0]?.status).toBe('needs-auth');
    expect(sentTokens).toEqual([undefined]);
    const manual = await updateMcpServer('remote', {
      headers: { authorization: 'Bearer invalid' },
    });
    expect(manual[0]).toMatchObject({ status: 'error', hasLogin: false });
  });

  it('在服务端撤销后停止提供工具，重新登录时若配置已被替换则丢弃结果', async () => {
    await addMcpServer({ name: 'remote', transport: 'http', url, headers: {} });
    await signInMcpServer('remote', authorize);
    const [tool] = await mcpTools();
    try {
      rejectCalls = true;
      await expect(call(tool!)).rejects.toThrow();
      expect(listMcpServers()[0]?.status).toBe('needs-auth');
      expect(await mcpTools()).toEqual([]);
    } finally {
      rejectCalls = false;
    }
    expect((await signInMcpServer('remote', authorize))[0]).toMatchObject({
      status: 'connected',
      toolCount: 1,
    });
    await expect(call(tool!)).rejects.toThrow('remote');
    await signOutMcpServer('remote');
    const [next] = await signInMcpServer('remote', async (address) => {
      updateConfigFile('mcp.json', (file) => {
        file.mcpServers = { remote: { url: origin + '/other' } };
      });
      await authorize(address);
    });
    expect(next).toMatchObject({ status: 'disconnected', hasLogin: false });
  });

  it('同地址编辑保留请求头，换地址不转交旧密钥，明确填写时只保存新值', async () => {
    const headers = { Authorization: 'Bearer t', 'X-API-Key': 'fixture' };
    const [view] = await addMcpServer({ name: 'remote', transport: 'http', url, headers });
    expect(view?.hasHeaders).toBe(true);
    expect(JSON.stringify(view)).not.toContain('fixture');
    await updateMcpServer('remote', { url, enabled: false });
    expect(storedConfigs().remote?.headers).toEqual(headers);
    sentTokens.length = 0;
    const [other] = await updateMcpServer('remote', { url: origin + '/other', enabled: true });
    expect(other).toMatchObject({ status: 'needs-auth', hasHeaders: false });
    expect(storedConfigs().remote?.headers).toEqual({});
    expect(sentTokens).toEqual([undefined]);
    const replacement = { authorization: 'Bearer t' };
    await updateMcpServer('remote', { url, headers: replacement });
    expect(storedConfigs().remote?.headers).toEqual(replacement);
    const [cleared] = await updateMcpServer('remote', mcpServerPatchSchema.parse({ headers: {} }));
    expect(cleared).toMatchObject({ status: 'needs-auth', hasHeaders: false });
    expect((await signInMcpServer('remote', authorize))[0]?.status).toBe('connected');
  });

  it('手填密钥的请求不跟随重定向，无凭据的连接仍可重定向', async () => {
    const redirect = origin + '/redirect';
    for (const name of ['Authorization', 'X-API-Key']) {
      sentTokens.length = 0;
      const [view] = await addMcpServer({
        name: 'remote',
        transport: 'http',
        url: redirect,
        headers: { [name]: 'Bearer t' },
      });
      expect(view?.status).toBe('error');
      expect(sentTokens).toHaveLength(1);
      await removeMcpServer('remote');
    }
    sentTokens.length = 0;
    const [view] = await addMcpServer({
      name: 'remote',
      transport: 'http',
      url: redirect,
      headers: {},
    });
    expect(view?.status).toBe('needs-auth');
    expect(sentTokens).toEqual([undefined, undefined]);
  });

  it('带请求头连接、发现并调用工具；请求头不进视图', async () => {
    const [view] = await addMcpServer({
      name: 'remote',
      transport: 'http',
      url,
      headers: { Authorization: 'Bearer t' },
    });
    expect(view).toMatchObject({ transport: 'http', status: 'connected', toolCount: 1 });
    expect(JSON.stringify(view)).not.toContain('Bearer');
    const [echo] = await mcpTools();
    await expect(call(echo!, { message: 'hi' })).resolves.toMatchObject({
      content: [{ type: 'text', text: 'http:hi' }],
    });
    expect(storedConfigs().remote).toMatchObject({
      type: 'http',
      headers: { Authorization: 'Bearer t' },
    });
  }, 20000);

  it('连接时展开环境变量，文件里保留原样；变量未设置时报错', async () => {
    vi.stubEnv('DELA_MCP_TOKEN', 't');
    const [view] = await addMcpServer({
      name: 'env-remote',
      transport: 'http',
      url,
      headers: { Authorization: 'Bearer ${DELA_MCP_TOKEN}' },
    });
    expect(view).toMatchObject({ status: 'connected' });
    expect(storedConfigs()['env-remote']?.headers).toEqual({
      Authorization: 'Bearer ${DELA_MCP_TOKEN}',
    });

    vi.unstubAllEnvs();
    const views = await refreshMcpServer('env-remote');
    expect(views.find(({ id }) => id === 'env-remote')).toMatchObject({
      status: 'error',
      error: '环境变量 DELA_MCP_TOKEN 未设置',
    });
  }, 20000);
});
