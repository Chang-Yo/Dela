import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { ActiveApp } from '@dela-agent/app-host';
import { requireGrant, type ConnectionAccess } from './access';
import { httpsUrl, type appBrowser } from './browser';
import type { Page, Media } from './pages';

const media = z.strictObject({
  url: httpsUrl,
  headers: z
    .record(
      z
        .string()
        .regex(/^(?:authorization|accept|referer|user-api-key|user-api-client-id|x-[\w-]+)$/i),
      z.string().max(16384),
    )
    .optional(),
  recipient: z.uuid().optional(),
  refresh: z.unknown().optional(),
  session: z.boolean().optional(),
});
export function issueMedia(
  app: ActiveApp,
  input: unknown,
  provide: (method: string, input?: unknown) => Promise<unknown>,
  browser: ReturnType<typeof appBrowser>,
  page: Page | undefined,
  recipients: Map<string, ConnectionAccess>,
) {
  requireGrant(app, 'media');
  const options = media.parse(input);
  const access = options.recipient ? recipients.get(options.recipient) : undefined;
  if (options.recipient && !access) throw new Error('媒体授权已过期');
  if (options.session) browser.check(options.url);
  let url = options.url;
  let renewal: Promise<void> | undefined;
  const read: Media = async (request) => {
    const signal = AbortSignal.any([request.signal, app.signal]);
    if (signal.aborted) return new Response(null, { status: 410 });
    if (options.refresh !== undefined && (await provide('media.check', options.refresh)) !== true)
      return new Response(null, { status: 403 });
    const update = async () => {
      if (options.refresh === undefined) throw new Error('媒体已过期');
      renewal ??= provide('media.refresh', options.refresh)
        .then((next) => {
          const value = httpsUrl.parse(next);
          if (new URL(value).origin !== new URL(options.url).origin)
            throw new Error('媒体来源已变化');
          url = value;
        })
        .finally(() => {
          renewal = undefined;
        });
      return renewal;
    };
    return streamResponse(
      new Request(request, { signal }),
      () => url,
      update,
      (target, req) => fetchMedia(target, req, options, browser),
    );
  };
  if (access) return access.media(read);
  if (!page) throw new Error('请先打开应用页面');
  return page.issue(read);
}

const NETWORK_TIMEOUT_MS = 15000;
const passHeaders = ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];

async function streamResponse(
  request: Request,
  current: () => string | undefined,
  refresh: () => Promise<void>,
  fetchUp: (url: string, request: Request) => Promise<Response>,
) {
  try {
    let response: Response | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      request.signal.throwIfAborted();
      const stream = current();
      if (!stream) return new Response(null, { status: 404 });
      try {
        response = await fetchUp(stream, request);
      } catch (error) {
        if (request.signal.aborted || attempt === 1) throw error;
        await delay(250, undefined, { signal: request.signal });
        continue;
      }
      if (attempt === 0 && (response.status === 401 || response.status === 403)) {
        await response.body?.cancel();
        // 其他 Range 可能已更新签名，避免每个旧请求各自重取。
        if (current() === stream) await refresh();
        continue;
      }
      if (attempt === 0 && [408, 500, 502, 503, 504].includes(response.status)) {
        await response.body?.cancel();
        await delay(250, undefined, { signal: request.signal });
        continue;
      }
      break;
    }
    if (!response) return new Response(null, { status: 502 });
    if (![200, 206, 416].includes(response.status)) {
      await response.body?.cancel();
      return new Response(null, { status: 502 });
    }
    const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (
      response.status !== 416 &&
      type &&
      type !== 'application/octet-stream' &&
      !/^(?:image\/(?:gif|png|webp|avif|bmp|jpe?g)|audio\/[\w.+-]+|video\/[\w.+-]+)$/.test(type)
    ) {
      await response.body?.cancel();
      return new Response(null, { status: 415 });
    }
    const headers = new Headers({
      'content-security-policy': "default-src 'none'; sandbox",
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
      'content-type': type && type !== 'application/octet-stream' ? type : 'video/mp4',
      'x-content-type-options': 'nosniff',
    });
    for (const name of passHeaders) {
      const value = response.headers.get(name);
      if (value) headers.set(name, value);
    }
    if (response.status === 416) headers.set('content-length', '0');
    if (request.method === 'HEAD' || response.status === 416) await response.body?.cancel();
    return new Response(
      request.method === 'HEAD' || response.status === 416 ? null : response.body,
      {
        status: response.status,
        headers,
      },
    );
  } catch (error) {
    return new Response(null, {
      status: error instanceof Error && error.name === 'TimeoutError' ? 504 : 502,
    });
  }
}

async function fetchMedia(
  target: string,
  request: Request,
  options: z.infer<typeof media>,
  browser: ReturnType<typeof appBrowser>,
): Promise<Response> {
  const controller = new AbortController();
  const signal = AbortSignal.any([request.signal, controller.signal]);
  const timeout = () =>
    setTimeout(
      () => controller.abort(new DOMException('视频响应超时', 'TimeoutError')),
      NETWORK_TIMEOUT_MS,
    );
  const headers = new Headers(options.headers);
  for (const name of ['range', 'if-range']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const timer = timeout();
  let response: Response;
  try {
    const init: RequestInit = {
      method: request.method,
      credentials: options.session ? 'include' : 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers,
      signal,
    };
    if (options.session) {
      browser.check(target);
      response = await (await browser.get()).fetch(target, init);
    } else response = await fetch(target, init);
  } catch (error) {
    throw signal.aborted ? signal.reason : error;
  } finally {
    clearTimeout(timer);
  }
  if (request.method === 'HEAD') {
    await response.body?.cancel();
    return new Response(null, { status: response.status, headers: response.headers });
  }
  const reader = response.body?.getReader();
  if (!reader) return response;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(output) {
        // 仅在下游需要数据时计时；暂停播放造成的背压不算网络超时。
        const timer = timeout();
        try {
          const chunk = await reader.read();
          if (chunk.done) output.close();
          else output.enqueue(chunk.value);
        } catch (error) {
          controller.abort();
          output.error(error);
        } finally {
          clearTimeout(timer);
        }
      },
      cancel(reason) {
        controller.abort();
        return reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(body, { status: response.status, headers: response.headers });
}
