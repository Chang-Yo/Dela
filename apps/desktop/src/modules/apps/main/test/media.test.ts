import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ActiveApp } from '@dela-agent/app-host';
import { manifest } from '@dela-agent/sdk/manifest';
import type { ConnectionAccess } from '../access';
import { appBrowser } from '../browser';
import { issueMedia } from '../media';
import { Page } from '../pages';

vi.mock('electron', () => ({}));
vi.mock('node:timers/promises', () => ({ setTimeout: async () => {} }));

const origin = 'https://media.example';
const initial = origin + '/movie.mp4?sign=original';
const next = origin + '/movie.mp4?sign=renewed';
const refresh = { view: 5, id: 12 };
const entry = 'dist/index.html';
const upstream = vi.fn<typeof fetch>();

function fixture() {
  const description = manifest.parse({
    id: 'example.viewer',
    name: 'Viewer',
    version: '1.0.0',
    apiVersion: 1,
    contributes: { views: [{ id: 'main', title: 'Video', entry }] },
    permissions: ['media', 'browser.session'],
    runtime: { location: 'local', entry: 'dist/server.js' },
    browserOrigins: [origin],
  });
  const controller = new AbortController();
  const app: ActiveApp = {
    id: description.id,
    publisher: 'a'.repeat(64),
    revision: 'b'.repeat(64),
    enabled: true,
    agent: false,
    directory: '',
    files: new Set([entry]),
    grants: description.permissions,
    manifest: description,
    signal: controller.signal,
  };
  const page = new Page(app, entry, null);
  const recipients = new Map<string, ConnectionAccess>();
  const provide = vi.fn<Parameters<typeof issueMedia>[2]>(async (method) => {
    if (method === 'media.check') return true;
    if (method === 'media.refresh') return next;
    throw new Error('Unexpected operation');
  });
  const browser = appBrowser(app, provide);
  const issue = (options: Record<string, unknown> = {}) =>
    issueMedia(app, { url: initial, ...options }, provide, browser, page, recipients);
  const serve = (url: string, init?: RequestInit) =>
    page.serve(new Request(url, init), new URL(url));
  return { app, page, recipients, controller, provide, issue, serve };
}

beforeEach(() => {
  vi.stubGlobal('fetch', upstream.mockReset().mockRejectedValue(new Error('Unexpected fetch')));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('binds the opaque handle to the requesting page and rechecks access before fetching', async () => {
  const { app, page, recipients, provide, issue, serve, controller } = fixture();
  const recipient = randomUUID();
  const target = new Page(
    { ...app, id: 'example.player', signal: new AbortController().signal },
    entry,
    null,
  );
  recipients.set(recipient, {
    signal: target.lifetime.signal,
    caller: target.app.id,
    publisher: app.publisher,
    media: (read) => target.issue(read),
  });
  const url = issue({ recipient, refresh });
  recipients.delete(recipient);
  expect(() => issue({ recipient, refresh })).toThrow();
  expect(url).toMatch(/^dela-resource:\/\/apps\//);
  expect(url).not.toContain('sign=');
  expect((await serve(url)).status).toBe(404);
  const read = () => target.serve(new Request(url), new URL(url));
  provide.mockResolvedValueOnce(false);
  expect((await read()).status).toBe(403);
  expect(provide).toHaveBeenCalledWith('media.check', refresh);
  controller.abort();
  expect((await read()).status).toBe(410);
  target.close();
  expect((await read()).status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
  expect(page.media.size).toBe(0);
});

it('rejects ungranted media, undeclared session sites, insecure URLs and cookie forwarding', () => {
  const { app, issue } = fixture();
  expect(() => issue({ url: 'http://media.example/file.mp4' })).toThrow();
  expect(() => issue({ headers: { Cookie: 'fixture' } })).toThrow();
  expect(() => issue({ session: true, url: 'https://third.example/file.mp4' })).toThrow();
  app.grants = ['media'];
  expect(() => issue({ session: true })).toThrow();
  app.grants = [];
  expect(() => issue()).toThrow();
  expect(upstream).not.toHaveBeenCalled();
});

it('renews concurrent expired ranges once and refuses to forward credentials to a new origin', async () => {
  const { issue, provide, serve } = fixture();
  const url = issue({ refresh, headers: { Authorization: 'fixture' } });
  upstream.mockImplementation(async (address) =>
    address === initial
      ? new Response(null, { status: 403 })
      : new Response(Uint8Array.of(1), { status: 206 }),
  );
  const responses = await Promise.all(
    ['bytes=0-0', 'bytes=9-9'].map((range) => serve(url, { headers: { range } })),
  );
  for (const response of responses) {
    expect(response.status).toBe(206);
    expect(await response.bytes()).toEqual(Uint8Array.of(1));
  }
  expect(provide.mock.calls.filter(([method]) => method === 'media.refresh')).toEqual([
    ['media.refresh', refresh],
  ]);
  expect(upstream.mock.calls.map(([address]) => address)).toEqual([initial, initial, next, next]);
  provide.mockResolvedValueOnce(true).mockResolvedValueOnce('https://third.example/movie.mp4');
  upstream.mockResolvedValueOnce(new Response(null, { status: 401 }));
  expect((await serve(url)).status).toBe(502);
  expect(upstream).toHaveBeenCalledTimes(5);
});

it('retries a temporary failure with the original range, omitting page credentials and response cookies', async () => {
  const { issue, serve } = fixture();
  upstream.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(
    new Response(Uint8Array.of(1, 2), {
      status: 206,
      headers: {
        'content-range': 'bytes 100-101/200',
        'content-length': '2',
        'set-cookie': 'fixture',
      },
    }),
  );
  const response = await serve(issue(), {
    headers: { Range: 'bytes=100-101', 'If-Range': '"file"', Authorization: 'page' },
  });
  expect(response.status).toBe(206);
  expect(response.headers.get('content-range')).toBe('bytes 100-101/200');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.has('set-cookie')).toBe(false);
  expect(await response.bytes()).toEqual(Uint8Array.of(1, 2));
  expect(upstream).toHaveBeenCalledTimes(2);
  for (const [, init] of upstream.mock.calls) {
    expect(init).toMatchObject({ cache: 'no-store', credentials: 'omit', redirect: 'error' });
    const headers = new Headers(init?.headers);
    expect(headers.get('range')).toBe('bytes=100-101');
    expect(headers.get('if-range')).toBe('"file"');
    expect(headers.has('authorization')).toBe(false);
  }
});

it('does not serve active content or return a body for HEAD and unsatisfiable ranges', async () => {
  const { issue, serve } = fixture();
  const url = issue();
  upstream
    .mockResolvedValueOnce(new Response('<html/>', { headers: { 'content-type': 'text/html' } }))
    .mockResolvedValueOnce(new Response(null, { headers: { 'content-length': '200' } }))
    .mockResolvedValueOnce(
      new Response('error', { status: 416, headers: { 'content-range': 'bytes */200' } }),
    );
  expect((await serve(url)).status).toBe(415);
  const head = await serve(url, { method: 'HEAD' });
  expect(head.body).toBeNull();
  expect(head.headers.get('content-length')).toBe('200');
  const range = await serve(url, { headers: { range: 'bytes=300-' } });
  expect(range.status).toBe(416);
  expect(range.headers.get('content-range')).toBe('bytes */200');
  expect(range.headers.get('content-length')).toBe('0');
  expect(range.body).toBeNull();
});

it('aborts the upstream when seeking cancels the response, but not when playback is paused', async () => {
  vi.useFakeTimers();
  const { issue, serve } = fixture();
  upstream.mockResolvedValueOnce(new Response(new ReadableStream()));
  const response = await serve(issue(), { headers: { range: 'bytes=100-' } });
  const signal = upstream.mock.calls[0]![1]!.signal!;
  await vi.advanceTimersByTimeAsync(60000);
  expect(signal.aborted).toBe(false);
  await response.body!.cancel();
  expect(signal.aborted).toBe(true);
});

it('times out missing headers and retries only once', async () => {
  vi.useFakeTimers();
  const { issue, serve } = fixture();
  upstream.mockImplementation(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init!.signal!;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  );
  const pending = serve(issue());
  await vi.advanceTimersByTimeAsync(60000);
  expect((await pending).status).toBe(504);
  expect(upstream).toHaveBeenCalledTimes(2);
});

it('ends a stalled response body instead of leaving the player waiting indefinitely', async () => {
  vi.useFakeTimers();
  const { issue, serve } = fixture();
  upstream.mockImplementation(async (_url, init) => {
    const signal = init!.signal!;
    return new Response(
      new ReadableStream({
        start(controller) {
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        },
      }),
    );
  });
  const response = await serve(issue());
  const finished = expect(response.arrayBuffer()).rejects.toMatchObject({ name: 'TimeoutError' });
  await vi.advanceTimersByTimeAsync(60000);
  await finished;
  expect(upstream).toHaveBeenCalledTimes(1);
});
