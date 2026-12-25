import { z } from 'zod';
import { freshness } from '../../../core/capabilities/domain-tools';
import { semesterSchema } from '../contract';
import { CampusAuthError, fetchCampusScript, requestCampusScript } from './cookies';

export const CAMPUS_ORIGIN = 'https://i.sjtu.edu.cn';
export const LOGIN_URL = `${CAMPUS_ORIGIN}/jaccountlogin`;
const TIMETABLE_URL = `${CAMPUS_ORIGIN}/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151`;

export function semesterParams(semester: string): { xnm: string; xqm: string } {
  const parsed = semesterSchema.safeParse(semester);
  if (!parsed.success) throw new Error('学期格式无效');
  const [year, , term] = parsed.data.split('-');
  const termCodes: Record<string, string> = { '1': '3', '2': '12', '3': '16' };
  return { xnm: year!, xqm: termCodes[term!]! };
}

export const teachingSemester = semesterSchema.refine(
  (value) => Number(value.slice(5, 9)) === Number(value.slice(0, 4)) + 1,
  'Use consecutive years',
);

const options = {
  service: '教学信息服务网',
  loginStatus: 901,
  loginError: '请在 Dela 重新登录校园账号',
  headers: { 'X-Requested-With': 'XMLHttpRequest' },
};

export function teachingPost(params: Record<string, string>, referer: string) {
  return {
    ...options,
    method: 'POST' as const,
    headers: {
      ...options.headers,
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Referer: referer,
    },
    body: new URLSearchParams(params).toString(),
  };
}

export function scheduleRequest(semester: string, week?: number) {
  const term = semesterParams(semester);
  if (week !== undefined)
    return {
      url: CAMPUS_ORIGIN + '/kbcx/xskbcxMobile_cxXsKb.html?gnmkdm=N2154',
      options: teachingPost(
        { ...term, zs: String(week), kblx: '1', doType: 'app', xh: '' },
        CAMPUS_ORIGIN + '/kbcx/xskbcxZccx_cxXskbcxIndex.html?gnmkdm=N2154',
      ),
    };
  return {
    url: TIMETABLE_URL,
    options: teachingPost(
      { ...term, kzlx: 'ck', xsdm: '' },
      CAMPUS_ORIGIN + '/kbcx/xskbcx_cxXsgrkbIndex.html?gnmkdm=N2151',
    ),
  };
}

export async function requestTeachingScript(
  url: string,
  request: Parameters<typeof requestCampusScript>[1] = options,
) {
  if (new URL(url).origin !== CAMPUS_ORIGIN) throw new Error('教学信息服务网地址无效');
  try {
    return await requestCampusScript(url, request);
  } catch (error) {
    if (!(error instanceof CampusAuthError)) throw error;
  }
  let next = new URL(LOGIN_URL);
  for (let step = 0; step < 10; step++) {
    if (next.origin !== CAMPUS_ORIGIN && next.origin !== 'https://jaccount.sjtu.edu.cn') break;
    const response = await fetchCampusScript(next.href);
    await response.body?.cancel();
    if (response.status === 200 && next.origin === CAMPUS_ORIGIN)
      return requestCampusScript(url, request);
    const location = response.headers.get('location');
    if (!location || response.status < 300 || response.status >= 400) break;
    next = new URL(location, next);
    if (next.origin === 'http://i.sjtu.edu.cn') next.protocol = 'https:';
  }
  throw new CampusAuthError(request.loginError);
}

export function readTeachingJson<T>(text: string, schema: z.ZodType<T>): T {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error('教学信息服务网没有返回预期的数据，请重新登录后再试');
  }
  const data = schema.safeParse(payload);
  if (!data.success) throw new Error('教学信息服务网返回的数据格式有变，请在教务网核对');
  return data.data;
}

export const teachingPage = z.int().positive().default(1);

export async function queryTeachingPage<T>(
  url: string,
  params: Record<string, string>,
  row: z.ZodType<T>,
  page: number,
  referer = url,
) {
  const text = await requestTeachingScript(
    url,
    teachingPost(
      {
        ...params,
        'queryModel.showCount': '30',
        'queryModel.currentPage': String(page),
      },
      referer,
    ),
  );
  const result = readTeachingJson(
    text,
    z.object({
      totalResult: z.number(),
      totalPage: z.number(),
      items: z.array(row),
    }),
  );
  return {
    freshness: freshness('realtime'),
    total: result.totalResult,
    page,
    nextPage: page < result.totalPage ? page + 1 : null,
    items: result.items,
  };
}
