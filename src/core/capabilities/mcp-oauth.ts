import { createHash } from 'node:crypto';
import { hostPorts } from '../ports';
import type {
  McpOAuthServerStore,
  McpOAuthState,
  OAuthChallenge,
} from '@earendil-works/pi-mcp/oauth';
import {
  hasCredential,
  readCredential,
  removeCredential,
  writeCredential,
} from '../data/credentials';

function credential(id: string) {
  return 'mcp-oauth-' + createHash('sha256').update(id).digest('hex');
}

export const hasMcpLogin = (id: string) => hasCredential(credential(id));
export const forgetMcpLogin = (id: string) => removeCredential(credential(id));

export function isOAuthUrl(url: URL): boolean {
  return (
    !url.username &&
    !url.password &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
  );
}

// 每个服务器名独立存储，实际连接地址（包括路径和参数）也必须完全匹配。
export function oauthStore(id: string, serverUrl: string, persist?: () => boolean) {
  const key = credential(id);
  const saved = readCredential(key);
  const stored = saved ? (JSON.parse(saved) as McpOAuthState) : undefined;
  let state = stored?.serverUrl === serverUrl ? stored : undefined;
  let refreshing = Promise.resolve();
  const store: McpOAuthServerStore = {
    load: () => state,
    save(next) {
      if (persist?.()) {
        if (next.tokens) saveMcpLogin(id, next);
        else if (state?.tokens) forgetMcpLogin(id);
      }
      state = next;
    },
    withRefreshLock(fn) {
      const result = refreshing.then(fn);
      refreshing = result.then(
        () => {},
        () => {},
      );
      return result;
    },
  };
  return store;
}

export function saveMcpLogin(id: string, state: McpOAuthState) {
  const { codeVerifier: _verifier, oauthState: _state, ...login } = state;
  writeCredential(credential(id), JSON.stringify(login));
}

export async function loginWithBrowser(
  id: string,
  serverUrl: string,
  challenge: OAuthChallenge,
  signal: AbortSignal,
  openBrowser: (url: string) => Promise<void>,
) {
  const oauth = await import('@earendil-works/pi-mcp/oauth');
  const server = new URL(serverUrl);
  const allowed = (url: URL) =>
    isOAuthUrl(url) && (url.protocol === 'https:' || url.origin === server.origin);
  if (
    !isOAuthUrl(server) ||
    (challenge.resourceMetadataUrl && !allowed(challenge.resourceMetadataUrl))
  )
    throw new Error('OAuth 登录需要安全的服务器地址。');

  // 授权期间的临时值只留在内存里，取消或失败时保留原有登录。
  const options = {
    serverUrl,
    clientName: 'Dela',
    store: oauthStore(id, serverUrl),
    settings: {},
    challenge,
    signal,
  };
  const { callback, redirectUrl } = await oauth.listenForLoopbackSignIn({
    ...options,
    renderPage: (page) =>
      '<!doctype html><meta charset="utf-8"><title>Dela</title><p>' +
      (page.ok ? '已收到授权，请返回 Dela 查看登录结果。' : '未完成授权，请返回 Dela 重试。') +
      '</p>',
  });
  try {
    const signIn = { ...options, redirectUrl };
    const authorization = await hostPorts().network.withAgentFetch(() =>
      oauth.startMcpSignIn(signIn),
    );
    if (authorization.kind === 'redirect') {
      if (!allowed(new URL(authorization.authorizationUrl)))
        throw new Error('授权页面地址不安全。');
      signal.throwIfAborted();
      const [response] = await Promise.all([
        oauth.waitForLoopbackSignIn({ callback, authorization, signal }),
        openBrowser(authorization.authorizationUrl),
      ]);
      await hostPorts().network.withAgentFetch(() =>
        oauth.completeMcpSignIn({ ...signIn, authorization, response }),
      );
    }
    const result = await options.store.load();
    signal.throwIfAborted();
    if (!result?.tokens) throw new Error('未收到登录凭据。');
    return result;
  } finally {
    await callback.close();
  }
}
