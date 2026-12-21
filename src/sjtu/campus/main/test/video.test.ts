import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppConnection } from '../../../../modules/apps';
import { CampusAuthError } from '../session';
import { parseStreams, registerVideoConnection, registerVideoTicket } from '../video';

const upstream = vi.hoisted(() => ({
  fetch: vi.fn(),
  request: vi.fn(),
  login: vi.fn(),
  watch: vi.fn(),
  connections: new Map<string, AppConnection>(),
}));
vi.mock('../../../../modules/apps', () => ({
  registerAppConnection: (name: string, provider: AppConnection) =>
    upstream.connections.set(name, provider),
}));
vi.mock('../session', () => ({
  CampusAuthError: class extends Error {},
  campusRequest: upstream.request,
  getCampusSession: async () => ({ fetch: upstream.fetch, cookies: { on: upstream.watch } }),
  hiddenCampusLogin: upstream.login,
  flushCampusSession: async () => {},
}));
vi.mock('node:timers/promises', () => ({ setTimeout: async () => {} }));
registerVideoConnection();
const read = upstream.connections.get('sjtu.campus/classroom.read')!;
const playback = upstream.connections.get('sjtu.campus/classroom.media')!;
let owner = 'student';
function changeAccount(next: string) {
  owner = next;
  upstream.watch.mock.calls[0]?.[1]({}, { domain: 'v.sjtu.edu.cn' });
}
beforeEach(() => {
  changeAccount('student');
  upstream.fetch.mockReset();
  upstream.request.mockReset().mockImplementation(async (_session, url: string) =>
    JSON.stringify(
      url.endsWith('/me')
        ? { code: '0', result: { user: { code: owner } } }
        : {
            result: {
              courseVodViewList: [
                {
                  url: 'https://live.sjtu.edu.cn/lecture.mp4?key=signed',
                  viewNum: 1,
                  vodTime: 3000,
                },
              ],
            },
          },
    ),
  );
  upstream.login.mockReset();
});
afterEach(() => vi.useRealTimers());
async function issue() {
  let serve: ((request: Request) => Promise<Response>) | undefined;
  const result = await playback.call(12, {
    signal: new AbortController().signal,
    media: (fn) => {
      serve = fn;
      return 'dela-resource://apps/page/opaque';
    },
  });
  expect(result).toEqual([
    { view: 1, duration: 3000, playbackUrl: 'dela-resource://apps/page/opaque' },
  ]);
  return serve!;
}
async function mediaRequest(init?: RequestInit) {
  const serve = await issue();
  return serve(new Request('https://app.dela.invalid/', init));
}

it('only grants the listed classroom operations and never sends credentials to caller-provided hosts', async () => {
  const access = { signal: new AbortController().signal, media: vi.fn() };
  for (const input of [
    'https://example.org/data',
    'https://v.sjtu.edu.cn/jy-application-resourcemanage/v1/list/termYear?redirect=1',
    'https://v.sjtu.edu.cn/jy-application-resourcemanage/authority/me',
  ]) {
    await expect(read.call(input, access)).rejects.toThrow();
  }
  expect(upstream.request).not.toHaveBeenCalled();
});
it('shares a login renewal, then invalidates issued streams on an account change', async () => {
  registerVideoTicket(async () => 'https://oc.sjtu.edu.cn/ticket');
  upstream.request.mockRejectedValueOnce(new CampusAuthError('expired'));
  expect(await Promise.all([read.account(), read.account()])).toEqual(['student', 'student']);
  expect(upstream.login).toHaveBeenCalledTimes(1);
  const serve = await issue();
  changeAccount('another');
  const result = await serve(new Request('https://app.dela.invalid/'));
  expect(result.status).toBe(403);
  expect(upstream.fetch).not.toHaveBeenCalled();
});
it('refreshes the media signature once for simultaneous expired ranges', async () => {
  const serve = await issue();
  upstream.fetch
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockImplementation(async () => new Response('ok'));
  const responses = await Promise.all([
    serve(new Request('https://app.dela.invalid/')),
    serve(new Request('https://app.dela.invalid/')),
  ]);
  expect(await Promise.all(responses.map((response) => response.text()))).toEqual(['ok', 'ok']);
  expect(
    upstream.request.mock.calls.filter(([, url]) => String(url).includes('course_vod_urls_new')),
  ).toHaveLength(2);
});

it('aborts upstream when a seek cancels the returned response body', async () => {
  let signal: AbortSignal | undefined;
  upstream.fetch.mockImplementation(async (_url, options) => {
    signal = options.signal;
    return new Response(new ReadableStream({ pull() {} }));
  });
  const response = await mediaRequest({ headers: { range: 'bytes=100-' } });
  await response.body!.cancel();
  expect(signal?.aborted).toBe(true);
  expect(upstream.fetch.mock.calls[0]![1].cache).toBe('no-store');
});

it('retries a temporary upstream failure while preserving the requested byte range', async () => {
  upstream.fetch.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(
    new Response(new Uint8Array([1, 2]), {
      status: 206,
      headers: { 'content-range': 'bytes 100-101/200', 'content-length': '2' },
    }),
  );
  const response = await mediaRequest({ headers: { range: 'bytes=100-101' } });
  expect(response.status).toBe(206);
  expect(response.headers.get('content-range')).toBe('bytes 100-101/200');
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2]);
  expect(
    upstream.fetch.mock.calls.map((call) => new Headers(call[1].headers).get('range')),
  ).toEqual(['bytes=100-101', 'bytes=100-101']);
});

it('times out an upstream that never sends headers, with a bounded retry', async () => {
  vi.useFakeTimers();
  upstream.fetch.mockImplementation(
    (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  );
  const pending = mediaRequest();
  await vi.advanceTimersByTimeAsync(60000);
  expect((await pending).status).toBe(504);
  expect(upstream.fetch).toHaveBeenCalledTimes(2);
});

it('ends a stalled response body instead of leaving the player waiting indefinitely', async () => {
  vi.useFakeTimers();
  let signal: AbortSignal | undefined;
  upstream.fetch.mockImplementation(async (_url, options) => {
    signal = options.signal;
    return new Response(
      new ReadableStream({
        start(controller) {
          signal!.addEventListener('abort', () => controller.error(signal!.reason), { once: true });
        },
      }),
    );
  });
  const response = await mediaRequest();
  const result = response.arrayBuffer().then(
    () => 'completed',
    () => 'failed',
  );
  await vi.advanceTimersByTimeAsync(60000);
  expect(await result).toBe('failed');
  expect(signal?.aborted).toBe(true);
});

it('keeps both valid streams and rejects links outside the known media host', () => {
  const streams = parseStreams({
    courseVodViewList: [
      { url: 'https://live.sjtu.edu.cn/a.mp4?key=test', viewNum: 1, vodTime: 3308 },
      { url: 'https://live.sjtu.edu.cn/b.mp4?key=test', viewNum: 5, vodTime: 3309 },
    ],
  });
  expect(streams.map(({ view, duration }) => ({ view, duration }))).toEqual([
    { view: 1, duration: 3308 },
    { view: 5, duration: 3309 },
  ]);
  expect(() =>
    parseStreams({ courseVodViewList: [{ url: 'https://example.com/a.mp4', viewNum: 1 }] }),
  ).toThrow('地址');
});
