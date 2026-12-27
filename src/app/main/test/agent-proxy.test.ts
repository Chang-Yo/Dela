import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { loadPi, openPiSession } from '../../../core/agent/pi';
import { verifyLlmModel } from '../../../core/agent/providers';
import { MockOpenAiServer } from '../../../core/agent/test/mock-openai-server';
import { fetchWebPage } from '../../../core/capabilities/web-fetch';
import { agentProcessEnv, hostPorts } from '../../../core/ports';
import { provideTestHostPorts } from '../../../core/test/host-mock';
import { reply, startMockModel } from '../../../core/test/mock-model';
import type { ProxySettings } from '../../../modules/settings/contract';
import { agentNetwork, installAgentFetch } from '../agent-proxy';

const { resolveProxy, saved } = vi.hoisted(() => ({
  resolveProxy: vi.fn<(url: string) => Promise<string>>(),
  saved: vi.fn<() => ProxySettings>(),
}));
vi.mock('electron', () => ({ session: { defaultSession: { resolveProxy } } }));
vi.mock('../../../modules/settings', () => ({ savedAgentProxy: saved }));

const hits: string[] = [];
let proxy: string;
const server = createServer((req, res) => {
  hits.push(req.url!);
  if (req.url === 'http://article.invalid/start') res.writeHead(302, { location: '/page' }).end();
  else res.writeHead(200, { 'content-type': 'text/plain' }).end('through proxy');
});
server.on('connect', (req, socket) => {
  hits.push(req.url!);
  socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
});

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  proxy = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  provideTestHostPorts({ network: agentNetwork });
  vi.stubGlobal('fetch', globalThis.fetch);
  installAgentFetch();
});

beforeEach(() => {
  hits.length = 0;
  resolveProxy.mockReset();
  saved.mockReturnValue({ mode: 'manual', url: proxy });
});

afterAll(() => {
  vi.unstubAllGlobals();
  server.closeAllConnections();
  server.close();
});

it('手动代理覆盖模型的流式检测与网页跳转，环回地址直连', async () => {
  const model = await MockOpenAiServer.start();
  try {
    saved.mockReturnValue({ mode: 'manual', url: new URL(model.baseUrl).origin });
    model.enqueue(reply('OK'));
    const result = await verifyLlmModel({
      baseUrl: 'http://model.invalid/v1',
      apiKey: 'test-only',
      model: 'example',
    });
    expect(result.ok).toBe(true);
    expect(model.requests[0]?.url).toBe('http://model.invalid/v1/chat/completions');
    await agentNetwork.fetch(proxy + '/local');
    expect(hits).toEqual(['/local']);
  } finally {
    await model.close();
  }
  saved.mockReturnValue({ mode: 'manual', url: proxy });
  const page = await fetchWebPage('http://article.invalid/start');
  expect(page.text).toBe('through proxy');
  expect(hits.slice(1)).toEqual(['http://article.invalid/start', 'http://article.invalid/page']);
});

it('同一个会话的下一轮直接使用新代理', async () => {
  const { server: first, provider, db } = await startMockModel();
  const second = await MockOpenAiServer.start();
  const cwd = hostPorts().paths.userData();
  const pi = await loadPi();
  provider.baseUrl = 'http://model.invalid/v1';
  saved.mockReturnValue({ mode: 'manual', url: new URL(first.baseUrl).origin });
  const { session } = await openPiSession({
    cwd,
    inMemory: pi.SessionManager.inMemory(cwd),
    selection: { provider, model: 'mock-model', effort: null },
    appendSystemPrompt: [],
    customTools: [],
    shellPath: 'bash',
    skillPaths: [],
    globalSkillDirs: [],
    disabledSkills: new Set(),
    disabledTools: [],
  });
  try {
    for (const model of [first, second]) {
      saved.mockReturnValue({ mode: 'manual', url: new URL(model.baseUrl).origin });
      model.enqueue(reply('OK'));
      await session.prompt('测试');
      expect(model.requests.map((request) => request.url)).toEqual([
        'http://model.invalid/v1/chat/completions',
      ]);
    }
  } finally {
    session.dispose();
    await first.close();
    await second.close();
    db.close();
  }
}, 20000);

it('HTTPS 经过代理建立隧道，拒绝连接就报错', async () => {
  await expect(agentNetwork.fetch('https://secure.invalid/')).rejects.toThrow();
  expect(hits).toEqual(['secure.invalid:443']);
});

it('系统代理按目标查询，只在 Pi 的异步调用内接管默认请求', async () => {
  saved.mockReturnValue({ mode: 'auto', url: '' });
  resolveProxy.mockResolvedValue(`PROXY ${new URL(proxy).host}; DIRECT`);
  const [catalog] = await Promise.all([
    agentNetwork.withAgentFetch(async () => {
      await Promise.resolve();
      return fetch('http://catalog.invalid/list');
    }),
    fetch(proxy + '/campus'),
  ]);
  expect(await catalog.text()).toBe('through proxy');
  expect(resolveProxy.mock.calls).toEqual([['http://catalog.invalid/list']]);
  expect(hits).toContain('/campus');
  expect(hits).toContain('http://catalog.invalid/list');
  const page = await agentNetwork.fetch('http://article.invalid/start');
  expect(await page.text()).toBe('through proxy');
  expect(resolveProxy).toHaveBeenLastCalledWith('http://article.invalid/page');
  resolveProxy.mockResolvedValue('SOCKS5 127.0.0.1:1080');
  await expect(agentNetwork.fetch('https://secure.invalid/')).rejects.toThrow();
});

it('仅替换子进程的代理变量，关闭后清掉继承的旧地址', async () => {
  const env = { PATH: 'test', ALL_PROXY: 'socks://old', http_proxy: 'http://old' };
  expect(await agentProcessEnv(env)).toMatchObject({
    PATH: 'test',
    http_proxy: proxy,
    HTTPS_PROXY: proxy,
    NODE_USE_ENV_PROXY: '1',
  });
  saved.mockReturnValue({ mode: 'auto', url: '' });
  resolveProxy.mockResolvedValueOnce('DIRECT').mockResolvedValueOnce('HTTPS server.test:443');
  expect(await agentProcessEnv(env)).toMatchObject({
    HTTP_PROXY: '',
    https_proxy: 'https://server.test:443',
  });
  saved.mockReturnValue({ mode: 'off', url: proxy });
  expect(await agentProcessEnv(env)).toEqual({ PATH: 'test' });
  expect(env.http_proxy).toBe('http://old');
});
