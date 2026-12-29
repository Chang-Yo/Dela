import { setTimeout as delay } from 'node:timers/promises';
import type { WebContents } from 'electron';
import { z } from 'zod';
import type { ClassroomVideo, VideoCourse, VideoCourseList, VideoTranscript } from '../contract';
import { CampusAuthError, fetchCampusScript, requestCampusScript } from '../../campus/runtime';
import { parseTranscript } from './transcript';

export { formatSegments, formatTranscript } from './transcript';

const VIDEO_HOME = 'https://v.sjtu.edu.cn/jy-application-resourcemanage-ui/';
const BASE = 'https://v.sjtu.edu.cn/jy-application-resourcemanage/v1';
// 官方页面自用的身份接口；Canvas LTI 取得的会话 Cookie 只作用于该路径，/cloud-rbac 不认。
const ME = 'https://v.sjtu.edu.cn/jy-application-resourcemanage/authority/me';
// 旁听（audit-course 系列）走资源门户后端，除 Cookie 外还要求登录跳转里下发的 jwt-token 头（2026-12 实测）。
const RESMGR = 'https://v.sjtu.edu.cn/jy-application-resmgr';
const RESMGR_HOME = 'https://v.sjtu.edu.cn/jy-application-resmgr-ui/';
const loginError = () => new Error('校园会话已失效，请登录交大视频');
interface RequestOptions {
  service: string;
  loginError: string;
  loginStatus?: number;
  headers?: Record<string, string>;
  method?: 'GET' | 'POST';
  body?: string;
}
const requestOptions: RequestOptions = {
  service: '交大视频',
  loginError: loginError().message,
  headers: { Accept: 'application/json', Referer: VIDEO_HOME },
};
// 身份接口未登录时返回 500 与 code -1，而不是 401。
const identityOptions: RequestOptions = { ...requestOptions, loginStatus: 500 };
const resmgrOptions: RequestOptions = {
  service: '交大视频',
  loginError: loginError().message,
  headers: {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Origin: 'https://v.sjtu.edu.cn',
    Referer: RESMGR_HOME,
  },
};
const object = z.record(z.string(), z.unknown());
const id = z.coerce.number().int().positive();
const requests = new Map<string, Promise<unknown>>();
let campusApi: Promise<typeof import('../../campus')> | undefined;
const desktopCampus = () => (campusApi ??= import('../../campus'));

function requestJson(url: string, key = url, init?: RequestOptions): Promise<unknown> {
  const pending = requests.get(key);
  if (pending) return pending;
  const task = (async () => {
    try {
      try {
        return await requestOnce(url, init);
      } catch (error) {
        if (!(error instanceof Error) || error.cause !== 'transient') throw error;
        await delay(250);
        return await requestOnce(url, init);
      }
    } finally {
      requests.delete(key);
    }
  })();
  requests.set(key, task);
  return task;
}

async function requestOnce(url: string, init?: RequestOptions): Promise<unknown> {
  const options = init ?? (url === ME ? identityOptions : requestOptions);
  let text: string;
  if (process.env.ELECTRON_RUN_AS_NODE === '1') {
    const { loadCanvasToken } = await import('../../canvas/runtime');
    try {
      text = await requestCampusScript(url, options);
    } catch (error) {
      if (!(error instanceof CampusAuthError) || !loadCanvasToken()) throw error;
      await loginWithCanvas();
      text = await requestCampusScript(url, options);
    }
  } else {
    const { CampusAuthError, campusRequest, getCampusSession } = await desktopCampus();
    const { loadCanvasToken } = await import('../../canvas');
    const campus = await getCampusSession();
    try {
      text = await campusRequest(campus, url, options);
    } catch (error) {
      if (!(error instanceof CampusAuthError) || !loadCanvasToken()) throw error;
      await loginWithCanvas();
      text = await campusRequest(campus, url, options);
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('交大视频没有返回预期数据，请重新登录');
  }
}

let canvasLogin: Promise<void> | undefined;

/** 已连接 Canvas 时以令牌登录交大视频，免去官方窗口；同时失效的请求共用一次登录。 */
async function loginWithCanvas(): Promise<void> {
  canvasLogin ??= (async () => {
    try {
      if (process.env.ELECTRON_RUN_AS_NODE === '1') {
        await loginWithCanvasScript();
        return;
      }
      const { hiddenCampusLogin, campusRequest, getCampusSession, flushCampusSession } =
        await desktopCampus();
      const { classroomLoginUrl } = await import('../../canvas');
      // 探测直接请求，不经 requestOnce，避免等待自身这次登录。
      await hiddenCampusLogin(
        await classroomLoginUrl(),
        async () =>
          checkIdentity(
            JSON.parse(await campusRequest(await getCampusSession(), ME, identityOptions)),
          ),
        captureResmgrToken,
      );
      await flushCampusSession();
    } catch (error) {
      throw new Error(
        `通过 Canvas 登录交大视频失败：${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      canvasLogin = undefined;
    }
  })();
  return canvasLogin;
}

async function loginWithCanvasScript(): Promise<void> {
  const { classroomLoginUrl, loadCanvasToken } = await import('../../canvas/runtime');
  resmgrCanvasToken = loadCanvasToken();
  resmgrToken = null;
  const { load } = await import('cheerio');
  let url = new URL(await classroomLoginUrl());
  let method = 'GET';
  let body: string | undefined;
  for (let step = 0; step < 15; step++) {
    if (!['https://oc.sjtu.edu.cn', 'https://v.sjtu.edu.cn'].includes(url.origin))
      throw new Error('课堂登录跳转到了非预期站点，请在课堂视频页面重新登录');
    captureResmgrToken(url.href);
    if (url.origin === 'https://v.sjtu.edu.cn' && url.pathname === new URL(VIDEO_HOME).pathname) {
      const token =
        url.searchParams.get('jwt_token') ??
        new URLSearchParams(url.hash.split('?')[1]).get('jwt_token');
      if (token) {
        checkIdentity(
          JSON.parse(
            await requestCampusScript(ME, {
              ...identityOptions,
              headers: { ...identityOptions.headers, 'jwt-token': token },
            }),
          ),
        );
        return;
      }
    }
    let response: Response;
    try {
      response = await fetchCampusScript(url.href, {
        method,
        body,
        headers:
          body === undefined ? undefined : { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
    } catch {
      throw new Error('无法连接课堂登录服务，请稍后重试');
    }
    const location = response.headers.get('location');
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      url = new URL(location, url);
      if (![307, 308].includes(response.status)) {
        method = 'GET';
        body = undefined;
      }
      await response.body?.cancel();
      continue;
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new Error(`课堂登录服务返回 ${response.status}`);
    }
    const $ = load(await response.text());
    const form = $('#tool_form, #authorization_redirect_form').first();
    if (!form.length || form.attr('method')?.toLowerCase() !== 'post' || !form.attr('action'))
      throw new Error('课堂登录页面已变化，请在课堂视频页面重新登录');
    const values = new URLSearchParams();
    form.find('input[name]').each((_, element) => {
      values.append($(element).attr('name')!, $(element).attr('value') ?? '');
    });
    url = new URL(form.attr('action')!, url);
    method = 'POST';
    body = values.toString();
  }
  throw new Error('课堂登录跳转次数过多，请在课堂视频页面重新登录');
}

function checkIdentity(response: unknown): void {
  const payload = object.safeParse(response);
  if (
    !payload.success ||
    String(payload.data.code) !== '0' ||
    !object.safeParse(payload.data.result).data?.user
  )
    throw loginError();
}

export async function checkVideoLogin(): Promise<void> {
  checkIdentity(await requestJson(ME));
}

export async function connectClassroom(parent: WebContents) {
  const { loadCanvasToken } = await import('../../canvas');
  const { openCampusLoginWindow, flushCampusSession } = await desktopCampus();
  if (loadCanvasToken())
    try {
      await loginWithCanvas();
      await checkVideoLogin();
      return { ok: true as const };
    } catch {
      // Canvas 登录失败时回落到官方登录窗口，由用户手动登录。
    }
  return openCampusLoginWindow({
    sender: parent,
    title: '登录交大视频',
    url: VIDEO_HOME,
    reached: (url) => url.startsWith(VIDEO_HOME),
    retryProbe: true,
    observe: captureResmgrToken,
    probe: async () => {
      await checkVideoLogin();
      await flushCampusSession();
    },
  });
}

let resmgrToken: string | null = null;
let resmgrCanvasToken: string | null = null;

// MCP 进程会跨多次调用存活。断开或更换 Canvas 账号后，旧账号的旁听令牌随之失效。
async function currentResmgrToken() {
  if (process.env.ELECTRON_RUN_AS_NODE === '1' && resmgrToken) {
    const { loadCanvasToken } = await import('../../canvas/runtime');
    if (!resmgrCanvasToken || resmgrCanvasToken !== loadCanvasToken()) {
      resmgrToken = null;
      resmgrCanvasToken = null;
    }
  }
  return resmgrToken;
}

let exchangedResmgrCode: string | undefined;

/** 登录跳转地址里带 jwt_token（或 OAuth code）时捕获取自；两条登录路径共用（桌面窗口通知 / 脚本自己走跳转）。 */
function captureResmgrToken(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.origin !== 'https://v.sjtu.edu.cn') return;
  const hash = new URLSearchParams(parsed.hash.split('?')[1] ?? '');
  const token = parsed.searchParams.get('jwt_token') ?? hash.get('jwt_token');
  if (token) {
    resmgrToken = token;
    return;
  }
  const code = parsed.searchParams.get('code') ?? hash.get('code');
  if (code && code !== exchangedResmgrCode) {
    exchangedResmgrCode = code;
    void exchangeResmgrCode(code);
  }
}

/** 部分登录路径以 OAuth code 收尾，用它与门户换取 jwt（参考实现记录的形态，未在实机验证）；失败不阻塞登录。 */
async function exchangeResmgrCode(code: string): Promise<void> {
  const url = `${RESMGR}/sso/login?code=${encodeURIComponent(code)}`;
  try {
    const text =
      process.env.ELECTRON_RUN_AS_NODE === '1'
        ? await requestCampusScript(url, resmgrOptions)
        : await (async () => {
            const { campusRequest, getCampusSession } = await desktopCampus();
            return await campusRequest(await getCampusSession(), url, resmgrOptions);
          })();
    const payload = z
      .object({ data: z.object({ jwt_token: z.string().min(1) }).nullish() })
      .safeParse(JSON.parse(text));
    if (payload.success && payload.data.data?.jwt_token) resmgrToken = payload.data.data.jwt_token;
  } catch {
    /* 兑换失败不阻塞登录：其余入口的跳转地址多数直接带 jwt_token。 */
  }
}

class ResmgrUnavailableError extends Error {}

/** 没有门户凭据且未连接 Canvas 时跳过旁听，已连接时的登录失败由课程列表报告。 */
async function ensureResmgrToken(): Promise<boolean> {
  if (await currentResmgrToken()) return true;
  const loadCanvasToken =
    process.env.ELECTRON_RUN_AS_NODE === '1'
      ? (await import('../../canvas/runtime')).loadCanvasToken
      : (await import('../../canvas')).loadCanvasToken;
  if (!loadCanvasToken()) return false;
  await loginWithCanvas();
  if (!resmgrToken) throw loginError();
  return true;
}

async function resmgrJson(path: string, body?: unknown): Promise<unknown> {
  const url = `${RESMGR}${path}`;
  const token = await currentResmgrToken();
  const options: RequestOptions = {
    ...resmgrOptions,
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...resmgrOptions.headers, ...(token ? { 'jwt-token': token } : {}) },
  };
  const response = await requestJson(url, `resmgr:${url}:${JSON.stringify(body ?? null)}`, options);
  const envelope = z
    .object({ code: z.union([z.string(), z.number()]), data: z.unknown().nullish() })
    .safeParse(response);
  if (!envelope.success) throw new Error('交大视频旁听数据格式已变化');
  if (String(envelope.data.code) !== '0') throw new ResmgrUnavailableError(loginError().message);
  return envelope.data.data;
}

/** jwt 过期或凭据被拒时静默重登一次再试；仍不可用抛出，由调用方决定降级还是报错。 */
async function resmgrRetrieve(path: string, body?: unknown): Promise<unknown> {
  try {
    return await resmgrJson(path, body);
  } catch (error) {
    if (!(error instanceof ResmgrUnavailableError)) throw error;
    try {
      await loginWithCanvas();
    } catch {
      throw error;
    }
    if (!resmgrToken) throw error;
    return await resmgrJson(path, body);
  }
}

function unwrap(payload: unknown): unknown {
  const parsed = object.safeParse(payload);
  if (!parsed.success) throw new Error('交大视频响应数据格式已变化');
  const result = parsed.data;
  if (result.status === 401 || result.status === 403 || result.code === '-1') throw loginError();
  if (
    result.ok === false ||
    result.dataOk === false ||
    (typeof result.status === 'number' && result.status !== 200)
  )
    throw new Error('交大视频接口请求失败');
  return result.result ?? result.data;
}

async function allPages(path: string, params: Record<string, string>): Promise<unknown[]> {
  const records: unknown[] = [];
  for (let page = 1; ; page++) {
    const query = new URLSearchParams({
      ...params,
      'page.pageIndex': String(page),
      'page.pageSize': '1000',
    });
    const response = await requestJson(`${BASE}/${path}?${query}`);
    const data = unwrap(response);
    // 官方接口的成功空分页使用 null（2026-10 实测）；只在第一页且明确零记录时接受。
    if (
      page === 1 &&
      z.object({ ok: z.literal(true), dataOk: z.literal(true) }).safeParse(response).success &&
      z
        .object({ records: z.null(), rowCount: z.literal(0), pageCount: z.literal(0) })
        .safeParse(data).success
    )
      return [];
    const parsed = z
      .object({
        records: z.array(z.unknown()),
        pageCount: z.number().int().nonnegative().optional(),
      })
      .safeParse(data);
    if (!parsed.success) throw new Error('交大视频列表数据格式已变化');
    records.push(...parsed.data.records);
    if (
      parsed.data.pageCount !== undefined
        ? page >= parsed.data.pageCount
        : parsed.data.records.length < 1000
    )
      return records;
  }
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** 毫秒时间戳按本地时区展开；服务端要的是 "YYYY-MM-DD HH:mm:ss" 文本（2026-12 实测其它格式返回零记录）。 */
function formatMs(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 学期查询的时间边界：开学日当天零时到结束日当天最后一秒。 */
function formatTermBound(ms: number, endOfDay: boolean): string {
  const day = formatMs(ms).slice(0, 10);
  return `${day} ${endOfDay ? '23:59:59' : '00:00:00'}`;
}

const RESMGR_PAGE_SIZE = 100;
const RESMGR_MAX_PAGES = 20;

/** 已批准的旁听课程（applyStatus=1）；resourceId 是后续视频/画面查询的资源 id，名字优先取资源名。 */
async function listAuditedCourses(termId: number): Promise<VideoCourse[] | null> {
  if (!(await ensureResmgrToken())) return null;
  const courses = new Map<number, VideoCourse>();
  for (let pageNo = 1; ; pageNo++) {
    if (pageNo > RESMGR_MAX_PAGES) throw new Error('交大视频旁听课程分页超出预期');
    const pageData = z
      .object({
        list: z.array(z.unknown()).nullish(),
        records: z.array(z.unknown()).nullish(),
        totalPage: z.coerce.number().int().nonnegative().nullish(),
      })
      .safeParse(await resmgrRetrieve('/audit-course/my', { pageNo, pageSize: RESMGR_PAGE_SIZE }));
    if (!pageData.success) throw new Error('交大视频旁听课程数据格式已变化');
    const items = pageData.data.records ?? pageData.data.list ?? [];
    for (const raw of items) {
      const item = z
        .object({
          acteId: id,
          applyStatus: z.coerce.number(),
          subjCode: z.string().nullish(),
          subjName: z.string(),
          auditCourseResources: z
            .array(z.object({ resourceId: id.nullable(), courseName: z.string().nullish() }))
            .nullish(),
        })
        .safeParse(raw);
      if (!item.success) throw new Error('交大视频旁听课程数据格式已变化');
      if (item.data.acteId !== termId || item.data.applyStatus !== 1) continue;
      for (const resource of item.data.auditCourseResources ?? []) {
        if (!resource.resourceId) continue;
        courses.set(resource.resourceId, {
          id: resource.resourceId,
          code: item.data.subjCode ?? '',
          name: resource.courseName ?? item.data.subjName,
          audited: true,
        });
      }
    }
    if (items.length < RESMGR_PAGE_SIZE) break;
    const totalPage = pageData.data.totalPage;
    if (typeof totalPage === 'number' && pageNo >= totalPage) break;
  }
  return [...courses.values()];
}

export async function listCourses(): Promise<VideoCourseList> {
  await checkVideoLogin();
  const termResponse = await requestJson(`${BASE}/list/termYear`);
  const terms = z
    .array(
      z.object({
        id,
        currentTerm: z.boolean().optional(),
        acteBeginDate: z.number().int().nonnegative(),
        acteEndDate: z.number().int().nonnegative(),
      }),
    )
    .safeParse(Array.isArray(termResponse) ? termResponse : unwrap(termResponse));
  if (!terms.success) throw new Error('交大视频学期数据格式已变化');
  // 列表末尾是最早的学期，缺少当前学期标记时改用日期区间。
  const now = Date.now();
  const term =
    terms.data.find((value) => value.currentTerm) ??
    terms.data.find((value) => value.acteBeginDate <= now && now <= value.acteEndDate);
  if (!term) return { courses: [] };
  const [enrolled, audited] = await Promise.allSettled([
    listEnrolledCourses(term),
    listAuditedCourses(term.id),
  ]);
  if (enrolled.status === 'rejected') {
    if (audited.status === 'rejected' || audited.value === null) throw enrolled.reason;
    return { courses: audited.value, warning: '普通课程加载失败' };
  }
  if (audited.status === 'rejected')
    return { courses: enrolled.value, warning: '旁听课程加载失败' };
  return { courses: [...enrolled.value, ...(audited.value ?? [])] };
}

async function listEnrolledCourses(term: {
  id: number;
  acteBeginDate: number;
  acteEndDate: number;
}): Promise<VideoCourse[]> {
  const records = (
    await allPages('myself/curriculum', {
      acteId: String(term.id),
      // 不带时间边界时服务端忽略 acteId 混返所有学期（2026-12 实测 523 条 id 10/11 混杂）。
      courBeginTime: formatTermBound(term.acteBeginDate, false),
      courEndTime: formatTermBound(term.acteEndDate, true),
    })
  ).filter((raw) => {
    // 时间边界生效后服务端只返本学期；逐条复核 acteId 兜底，防止服务端再次放宽。
    const course = z.object({ acteId: id }).safeParse(raw);
    if (!course.success) throw new Error('交大视频课程学期数据格式已变化');
    return course.data.acteId === term.id;
  });
  // 点播列表跨学期，只补充本学期的课程。
  records.push(
    ...(
      await allPages('group_subject_vod_list/t-1', {
        'page.orders[0].asc': 'false',
        'page.orders[0].field': 'courBeginTime',
      })
    ).filter((raw) => {
      const course = z.object({ acteId: id }).safeParse(raw);
      if (!course.success) throw new Error('交大视频课程学期数据格式已变化');
      return course.data.acteId === term.id;
    }),
  );
  const courses = new Map<number, VideoCourse>();
  for (const raw of records) {
    const course = z
      .object({ teclId: id.nullable(), subjCode: z.string().nullish(), subjName: z.string() })
      .safeParse(raw);
    if (!course.success) throw new Error('交大视频课程数据格式已变化');
    if (course.data.teclId)
      courses.set(course.data.teclId, {
        id: course.data.teclId,
        code: course.data.subjCode ?? '',
        name: course.data.subjName,
      });
  }
  return [...courses.values()];
}

/** 旁听课程的全部录像：走门户 detail 接口，用 refId 作为后续画面查询的 id。 */
async function listAuditedVideos(courseId: number): Promise<ClassroomVideo[]> {
  const detail = z
    .object({
      videos: z
        .array(
          z.object({
            id: id.nullish(),
            refId: id.nullish(),
            sort: z.union([z.string(), z.number()]).nullish(),
            courBeginTime: z.number().nullish(),
            courEndTime: z.number().nullish(),
          }),
        )
        .nullish(),
    })
    .safeParse(
      await resmgrRetrieve('/resmgr-resource/detail/auditCourse', {
        resourceId: id.parse(courseId),
      }),
    );
  if (!detail.success) throw new Error('交大视频旁听课程数据格式已变化');
  return (
    (detail.data.videos ?? [])
      // 没有 refId 的录像取不到播放地址，跳过而不是让整门课失败。
      .filter((video) => Boolean(video.refId))
      .map((video) => ({
        id: video.refId!,
        portal: { resourceId: courseId, resVideoId: video.id ?? undefined },
        start: video.courBeginTime ? formatMs(video.courBeginTime) : '',
        end: video.courEndTime ? formatMs(video.courEndTime) : '',
        room: '',
        period: String(video.sort ?? ''),
        audited: true,
      }))
  );
}

export async function listVideos(courseId: number, audited = false): Promise<ClassroomVideo[]> {
  if (audited) return listAuditedVideos(courseId);
  await checkVideoLogin();
  const records = await allPages('subject_vod_list_new', {
    teclIds: String(id.parse(courseId)),
    'page.orders[0].asc': 'false',
    'page.orders[0].field': 'courBeginTime',
  });
  return records.map((raw) => {
    const video = z
      .object({
        id,
        courBeginTime: z.string(),
        courEndTime: z.string(),
        clroName: z.string().nullish(),
        letiNumber: z.union([z.string(), z.number()]).nullish(),
      })
      .safeParse(raw);
    if (!video.success) throw new Error('交大视频录像数据格式已变化');
    return {
      id: video.data.id,
      start: video.data.courBeginTime,
      end: video.data.courEndTime,
      room: video.data.clroName ?? '',
      period: String(video.data.letiNumber ?? ''),
    };
  });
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

/** 旁听录像的画面列表：门户 ivs 接口按 refId 返回各视角直链。 */
export function parseAuditedStreams(
  payload: unknown,
): Array<{ url: string; view: number; duration: number }> {
  const parsed = z
    .object({
      videoInfos: z.array(
        z.object({
          angle: z.coerce.number().int().nonnegative(),
          extendPlayUrls: z.array(z.string()).nullish(),
          playUrls: z.array(z.string()).nullish(),
          videoUrl: z.string().nullish(),
        }),
      ),
    })
    .safeParse(payload);
  if (!parsed.success) throw new Error('暂未获取到可播放录像，请稍后重试', { cause: parsed.error });
  return parsed.data.videoInfos
    .map((info) => ({
      raw: info.extendPlayUrls?.[0] ?? info.playUrls?.[0] ?? info.videoUrl ?? '',
      view: info.angle,
    }))
    .filter((stream) => Boolean(stream.raw))
    .map((stream) => {
      // 参考实现里部分地址以 // 开头；官方旁听直链的具体格式还未在真实旁听账号上核验，
      // 因此只校验安全相关的部分（https、已知媒体域名、无内嵌凭据），不要求 .mp4 后缀。
      const url = new URL(stream.raw.startsWith('//') ? `https:${stream.raw}` : stream.raw);
      if (
        url.protocol !== 'https:' ||
        url.hostname !== 'live.sjtu.edu.cn' ||
        (url.port && url.port !== '443') ||
        url.username ||
        url.password
      )
        throw new Error('交大视频返回了不支持的媒体地址');
      return { url: url.href, view: stream.view, duration: 0 };
    });
}

export async function getStreams(videoId: number, audited = false) {
  if (audited) {
    const streams = parseAuditedStreams(
      await resmgrRetrieve(`/resmgr-ivs-res/vod-info-by-course-id?courseId=${id.parse(videoId)}`),
    );
    if (streams.length === 0) throw new Error('暂未获取到可播放录像，请稍后重试');
    return streams;
  }
  await checkVideoLogin();
  return parseStreams(
    unwrap(await requestJson(`${BASE}/course_vod_urls_new?courseId=${id.parse(videoId)}`)),
  );
}

const TRANSCRIPT_TTL_MS = 5 * 60 * 1000;
const TRANSCRIPT_CACHE_BYTES = 1024 * 1024;
let cachedTranscript: VideoTranscript | undefined;
let transcriptTimer: ReturnType<typeof setTimeout> | undefined;
let transcriptSessionWatched = false;
let transcriptGeneration = 0;

function clearTranscriptCache(): void {
  cachedTranscript = undefined;
  clearTimeout(transcriptTimer);
  transcriptTimer = undefined;
}

export async function getTranscript(
  videoId: number,
  audited = false,
  portal?: ClassroomVideo['portal'],
): Promise<VideoTranscript | null> {
  videoId = id.parse(videoId);
  if (audited) {
    const path = '/transfer/translate/front/detail';
    const resourceId = portal?.resourceId;
    for (const useOriginal of [true, false]) {
      const data = await resmgrRetrieve(path, {
        taskPlatform: 1,
        resourceId,
        courseId: videoId,
        useOriginal,
      });
      const transcript = parseTranscript(data, videoId);
      if (transcript) return transcript;
    }
    if (!portal?.resVideoId) return null;
    const data = await resmgrRetrieve(path, {
      taskPlatform: 2,
      resourceId,
      resVideoId: portal.resVideoId,
    });
    return parseTranscript(data, videoId);
  }
  if (process.env.ELECTRON_RUN_AS_NODE !== '1') {
    const { getCampusSession } = await desktopCampus();
    const campus = await getCampusSession();
    if (!transcriptSessionWatched) {
      campus.cookies.on('changed', (_event, cookie) => {
        const domain = cookie.domain?.replace(/^\./, '');
        if (domain && ('v.sjtu.edu.cn' === domain || 'v.sjtu.edu.cn'.endsWith(`.${domain}`))) {
          transcriptGeneration++;
          clearTranscriptCache();
        }
      });
      transcriptSessionWatched = true;
    }
  }
  const generation = transcriptGeneration;
  try {
    // 抓取请求自身会以 401/403/重定向/code:-1 报登录失效；/me 只用于缓存命中的复核。
    // 会话在请求期间更新（重新登录或 Canvas 自动登录）时按新会话重取，不返回旧会话的结果。
    if (cachedTranscript?.videoId === videoId) {
      await checkVideoLogin();
      if (generation !== transcriptGeneration) return await getTranscript(videoId);
      return structuredClone(cachedTranscript);
    }
    const url = `${BASE}/course/ai/translate/${videoId}?useOriginal=true`;
    const response = await requestJson(url, `${generation}:${url}`);
    if (generation !== transcriptGeneration) return await getTranscript(videoId);
    const empty = z
      .object({ code: z.null(), status: z.literal(200), ok: z.literal(true), data: z.null() })
      .safeParse(response).success;
    const transcript = parseTranscript(empty ? null : unwrap(response), videoId);
    if (transcript && process.env.ELECTRON_RUN_AS_NODE !== '1') {
      clearTranscriptCache();
      if (Buffer.byteLength(JSON.stringify(transcript), 'utf8') <= TRANSCRIPT_CACHE_BYTES) {
        cachedTranscript = structuredClone(transcript);
        transcriptTimer = setTimeout(clearTranscriptCache, TRANSCRIPT_TTL_MS);
        transcriptTimer.unref();
      }
    }
    return transcript;
  } catch (error) {
    clearTranscriptCache();
    throw error;
  }
}
