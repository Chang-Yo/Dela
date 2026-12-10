import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const credentials = vi.hoisted(() => new Map<string, string>());
vi.mock('../../../../core/data/credentials', () => ({
  readCredential: (name: string) => credentials.get(name) ?? null,
  writeCredential: (name: string, value: string) => credentials.set(name, value),
}));
vi.mock('../../../canvas/runtime', () => ({
  loadCanvasToken: () => 'canvas-token',
  classroomLoginUrl: async () => 'https://oc.sjtu.edu.cn/entry',
}));

import { checkVideoLogin } from '../api';

beforeEach(() => {
  credentials.clear();
  vi.stubEnv('ELECTRON_RUN_AS_NODE', '1');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('completes Canvas LTI forms once and shares the resulting cookie with later script requests', async () => {
  const visits: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: RequestInit) => {
      const path = new URL(url).pathname;
      const headers = new Headers(options.headers);
      visits.push(path);
      expect(options.redirect).toBe('manual');
      if (path === '/entry')
        return new Response(null, {
          status: 302,
          headers: {
            Location: '/tool',
            'Set-Cookie': 'canvas-session=present; Path=/; Secure',
          },
        });
      if (path === '/tool') {
        expect(headers.get('cookie')).toContain('canvas-session=present');
        return new Response(
          '<form id="tool_form" method="POST" action="https://v.sjtu.edu.cn/init"><input name="login_hint" value="hint&amp;value"></form>',
        );
      }
      if (path === '/init') {
        expect(options.method).toBe('POST');
        expect(headers.get('content-type')).toBe('application/x-www-form-urlencoded');
        expect(new URLSearchParams(String(options.body)).get('login_hint')).toBe('hint&value');
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://oc.sjtu.edu.cn/authorize' },
        });
      }
      if (path === '/authorize') {
        expect(options.method).toBe('GET');
        expect(options.body).toBeUndefined();
        return new Response(
          '<form id="authorization_redirect_form" method="post" action="https://v.sjtu.edu.cn/launch"><input name="id_token" value="signed-token"></form>',
        );
      }
      if (path === '/launch') {
        expect(new URLSearchParams(String(options.body)).get('id_token')).toBe('signed-token');
        return new Response(null, {
          status: 302,
          headers: { Location: '/jy-application-resourcemanage-ui/#/?jwt_token=video-token' },
        });
      }
      expect(path).toBe('/jy-application-resourcemanage/authority/me');
      if (headers.get('jwt-token') === 'video-token')
        return Response.json(
          { code: '0', result: { user: {} } },
          { headers: { 'Set-Cookie': 'video-session=restored; Path=/; Secure; HttpOnly' } },
        );
      if (headers.get('cookie')?.includes('video-session=restored'))
        return Response.json({ code: '0', result: { user: {} } });
      return Response.json({ code: '-1' }, { status: 500 });
    }),
  );
  await Promise.all([checkVideoLogin(), checkVideoLogin()]);
  await checkVideoLogin();
  expect(visits.filter((path) => path === '/entry')).toHaveLength(1);
  expect(visits.filter((path) => path.endsWith('/authority/me'))).toHaveLength(4);
  expect(credentials.get('campus-cookies')).toContain('restored');
});

it('stops before sending login form secrets to an unexpected origin', async () => {
  const fetch = vi.fn(async (url: string) =>
    url.endsWith('/authority/me')
      ? new Response(null, { status: 401 })
      : new Response(
          '<form id="tool_form" method="post" action="https://example.com/collect"><input name="id_token" value="secret"></form>',
        ),
  );
  vi.stubGlobal('fetch', fetch);
  await expect(checkVideoLogin()).rejects.toThrow('非预期站点');
  expect(fetch).toHaveBeenCalledTimes(2);
});
