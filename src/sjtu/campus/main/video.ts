import { setTimeout as delay } from 'node:timers/promises';
import type { WebContents } from 'electron';
import { z } from 'zod';
import { hostPorts } from '@dela/platform/ports';
import { registerAppConnection } from '../../../modules/apps';
import {
  CampusAuthError,
  campusRequest,
  flushCampusSession,
  getCampusSession,
  hiddenCampusLogin,
  openCampusLoginWindow,
} from './session';

const VIDEO_HOME = 'https://v.sjtu.edu.cn/jy-application-resourcemanage-ui/';
const BASE = 'https://v.sjtu.edu.cn/jy-application-resourcemanage/v1';
// 官方页面自用的身份接口；Canvas LTI 取得的会话 Cookie 只作用于该路径，/cloud-rbac 不认。
const ME = 'https://v.sjtu.edu.cn/jy-application-resourcemanage/authority/me';
const loginError = () => new Error('校园会话已失效，请登录交大视频');
const requestOptions = {
  service: '交大视频',
  loginError: loginError().message,
  headers: { Accept: 'application/json', Referer: VIDEO_HOME },
};
// 身份接口未登录时返回 500 与 code -1，而不是 401。
const identityOptions = { ...requestOptions, loginStatus: 500 };
const object = z.record(z.string(), z.unknown());
const id = z.coerce.number().int().positive();

let canvasTicket: (() => Promise<string | null>) | undefined;
export function registerVideoTicket(getTicket: () => Promise<string | null>) {
  canvasTicket = getTicket;
}

async function request(url: string) {
  const campus = await getCampusSession();
  const read = () => campusRequest(campus, url, url === ME ? identityOptions : requestOptions);
  const raw = await read().catch(async (error: unknown) => {
    if (!(error instanceof Error) || error.cause !== 'transient') throw error;
    await delay(250);
    return read();
  });
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error('交大视频返回了无效数据');
  }
}

async function identity() {
  const parsed = z
    .object({ code: z.coerce.string(), result: z.object({ user: object }) })
    .safeParse(await request(ME));
  if (!parsed.success || parsed.data.code !== '0') throw new CampusAuthError(loginError().message);
  const user = parsed.data.result.user;
  const identifier = user.code ?? user.id ?? user.userId ?? user.userCode;
  if (
    (typeof identifier !== 'string' && typeof identifier !== 'number') ||
    !String(identifier).trim()
  )
    throw new Error('无法核对当前校园账号');
  return String(identifier);
}

let renewing: Promise<void> | undefined;
async function renew() {
  const ticket = await canvasTicket?.();
  if (!ticket) throw loginError();
  await hiddenCampusLogin(ticket, async () => {
    await identity();
  });
  await flushCampusSession();
}

async function authorized<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof CampusAuthError)) throw error;
    renewing ??= renew().finally(() => {
      renewing = undefined;
    });
    try {
      await renewing;
    } catch {
      throw loginError();
    }
    return read();
  }
}

let checking: Promise<string> | undefined;
let verified: { id: string; until: number } | undefined;
let observing = false;
let generation = 0;
async function account() {
  const campus = await getCampusSession();
  if (!observing) {
    observing = true;
    campus.cookies.on('changed', (_event, cookie) => {
      const domain = cookie.domain?.replace(/^\./, '');
      if (domain === 'v.sjtu.edu.cn' || domain === 'sjtu.edu.cn') {
        generation++;
        verified = undefined;
      }
    });
  }
  // 同一段播放会连续请求多个 Range。Cookie 一变就重新核对身份。
  if (verified && verified.until > Date.now()) return verified.id;
  const current = generation;
  checking ??= authorized(identity)
    .then((id) => {
      if (current === generation) verified = { id, until: Date.now() + 10000 };
      return id;
    })
    .finally(() => {
      checking = undefined;
    });
  return checking;
}
const resource = z
  .string()
  .max(1024)
  .refine((value) => {
    const url = new URL(value, BASE + '/');
    if (
      url.origin !== 'https://v.sjtu.edu.cn' ||
      !url.href.startsWith(BASE + '/') ||
      url.href !== value
    )
      return false;
    const name = url.pathname.slice(new URL(BASE).pathname.length + 1);
    const allowed = new Set([
      'list/termYear',
      'myself/curriculum',
      'group_subject_vod_list/t-1',
      'subject_vod_list_new',
    ]);
    if (!allowed.has(name) && !/^course\/ai\/translate\/\d+$/.test(name)) return false;
    const keys = new Set([
      'acteId',
      'courBeginTime',
      'courEndTime',
      'teclIds',
      'page.pageIndex',
      'page.pageSize',
      'page.orders[0].asc',
      'page.orders[0].field',
      'useOriginal',
    ]);
    return (
      !url.hash &&
      [...url.searchParams].every(
        ([k, v]) => keys.has(k) && /^(?:\d{1,16}|true|false|courBeginTime)?$/.test(v),
      )
    );
  }, '课堂视频接口不在授权范围内');
export function registerVideoConnection() {
  registerAppConnection('sjtu.campus/classroom.read', {
    account,
    async call(input, { signal }) {
      if (input === 'login') {
        try {
          await account();
          return { ok: true };
        } catch {
          signal.throwIfAborted();
          const result = await openCampusLoginWindow({
            sender: hostPorts().workspaceClient() as WebContents,
            title: '登录交大视频',
            url: VIDEO_HOME,
            reached: (url) => url.startsWith(VIDEO_HOME),
            retryProbe: true,
            probe: async () => {
              await identity();
              await flushCampusSession();
            },
          });
          if (!result.ok) throw new Error(result.error);
          return result;
        }
      }
      const url = resource.parse(input);
      const who = await account();
      signal.throwIfAborted();
      const result = await authorized(() => request(url));
      if ((await account()) !== who) throw new Error('校园账号已切换，请重试');
      return result;
    },
  });
  registerAppConnection('sjtu.campus/classroom.media', {
    account,
    async call(input, access) {
      const videoId = id.parse(input);
      const owner = await account();
      let streams = await getStreams(videoId);
      if (!streams.length) throw new Error('暂未获取到可播放录像，请稍后重试');
      let renewal: Promise<void> | undefined;
      return streams.map(({ view, duration }) => ({
        view,
        duration,
        playbackUrl: access.media(async (request) => {
          const current = () => streams.find((item) => item.view === view)?.url;
          if ((await account()) !== owner) return new Response(null, { status: 403 });
          const refresh = () => {
            renewal ??= getStreams(videoId)
              .then((next) => {
                streams = next;
              })
              .finally(() => {
                renewal = undefined;
              });
            return renewal;
          };
          return streamResponse(request, current, refresh);
        }),
      }));
    },
  });
}
async function getStreams(videoId: number) {
  const data = object.parse(
    await authorized(() => request(BASE + '/course_vod_urls_new?courseId=' + videoId)),
  );
  return parseStreams(data.result ?? data.data);
}

export function parseStreams(
  payload: unknown,
): Array<{ url: string; view: number; duration: number }> {
  const parsed = z
    .object({
      courseVodViewList: z.array(
        z.object({
          url: z.string(),
          viewNum: id,
          vodTime: z.coerce.number().nonnegative().nullish(),
        }),
      ),
    })
    .safeParse(payload);
  if (!parsed.success) throw new Error('暂未获取到可播放录像，请稍后重试', { cause: parsed.error });
  return parsed.data.courseVodViewList.map((stream) => {
    const url = new URL(stream.url);
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'live.sjtu.edu.cn' ||
      (url.port && url.port !== '443') ||
      url.username ||
      url.password ||
      !url.pathname.toLowerCase().endsWith('.mp4')
    )
      throw new Error('交大视频返回了不支持的媒体地址');
    return { url: url.href, view: stream.viewNum, duration: stream.vodTime ?? 0 };
  });
}

const NETWORK_TIMEOUT_MS = 15000;
const passHeaders = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
];

async function streamResponse(
  request: Request,
  current: () => string | undefined,
  refresh: () => Promise<void>,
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
    const headers = new Headers({
      'cache-control': 'no-store',
      'content-type': response.headers.get('content-type') ?? 'video/mp4',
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

async function fetchUp(target: string, request: Request): Promise<Response> {
  const campus = await getCampusSession();
  const controller = new AbortController();
  const signal = AbortSignal.any([request.signal, controller.signal]);
  const timeout = () =>
    setTimeout(
      () => controller.abort(new DOMException('视频响应超时', 'TimeoutError')),
      NETWORK_TIMEOUT_MS,
    );
  const headers = new Headers();
  for (const name of ['range', 'if-range']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const timer = timeout();
  let response: Response;
  try {
    response = await campus.fetch(target, {
      method: request.method,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers,
      signal,
    });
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
