import { session } from 'electron';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Agent, Dispatcher1Wrapper, ProxyAgent } from 'undici';
import { createLogger, safeUrlHost } from '../../core/observability';
import type { Network } from '../../core/ports';
import { savedAgentProxy } from '../../modules/settings';

const networkLog = createLogger('network');

const bypass = 'localhost,127.0.0.1,::1,[::1]';
const sdkRequest = new AsyncLocalStorage<boolean>();
const request = globalThis.fetch;
const localHost = /^(?:127(?:\.\d+){3}|\[::1\]|(?:.+\.)?localhost\.?)$/;

// Pi 的目录刷新和 MCP 登录只能用全局 fetch。只给这些调用及其异步步骤选代理，校园请求仍用原函数。
export function installAgentFetch() {
  globalThis.fetch = (input, init) =>
    sdkRequest.getStore() ? agentNetwork.fetch(input, init) : request(input, init);
}

async function systemProxy(url: string): Promise<string> {
  const rule = await session.defaultSession.resolveProxy(url);
  const [kind, address] = rule.split(';')[0]!.trim().split(/\s+/);
  if (kind === 'DIRECT') return '';
  if (kind === 'PROXY' || kind === 'HTTP') return `http://${address}`;
  if (kind === 'HTTPS') return `https://${address}`;
  throw new Error('系统代理不是 HTTP 或 HTTPS 代理，请手动设置 Agent 代理');
}

async function proxyEnv(): Promise<Record<string, string>> {
  const { mode, url } = savedAgentProxy();
  if (mode === 'off') return {};
  // 子进程的环境变量只能按协议填一个地址，查询系统规则不会向示例网址发请求。
  const [http, https] =
    mode === 'manual'
      ? [url, url]
      : await Promise.all([
          systemProxy('http://example.com/'),
          systemProxy('https://example.com/'),
        ]);
  if (!http && !https) return {};
  return {
    http_proxy: http,
    HTTP_PROXY: http,
    https_proxy: https,
    HTTPS_PROXY: https,
    no_proxy: bypass,
    NO_PROXY: bypass,
    NODE_USE_ENV_PROXY: '1',
  };
}

function createAgentNetwork(): Network {
  const direct = new Agent();
  const proxies = new Map<string, ProxyAgent>();
  return {
    withAgentFetch: (operation) => sdkRequest.run(true, operation),
    proxyEnv,
    fetch(input, init) {
      const { mode, url } = savedAgentProxy();
      // Node 24 的 fetch 使用 Undici 旧版接口。跳转后按新地址重新查询系统代理。
      const dispatcher = new Dispatcher1Wrapper(
        direct.compose((send) => (options, handler) => {
          const target = new URL(options.origin!);
          if (mode === 'off' || localHost.test(target.hostname)) return send(options, handler);
          const dispatch = (address: string) => {
            if (!address) return send(options, handler);
            let proxy = proxies.get(address);
            if (!proxy) {
              proxy = new ProxyAgent(address);
              proxies.set(address, proxy);
            }
            return proxy.dispatch(options, handler);
          };
          if (mode === 'manual') return dispatch(url);
          void systemProxy(target.origin + options.path)
            .then(dispatch)
            .catch((error) => {
              networkLog.warn('proxy.resolve_failed', {
                data: { mode, host: safeUrlHost(target.origin) },
                error,
              });
              handler.onResponseError?.(null!, error);
            });
          return true;
        }),
      );
      return request(input, { ...init, dispatcher } as RequestInit);
    },
  };
}

export const agentNetwork = createAgentNetwork();
