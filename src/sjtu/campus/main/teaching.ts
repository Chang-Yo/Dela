import type { WebContents } from 'electron';
import { z } from 'zod';
import { currentSemester, semesterSchema } from '../contract';
import {
  campusRequest,
  flushCampusSession,
  getCampusSession,
  openCampusLoginWindow,
} from './session';

const CAMPUS_ORIGIN = 'https://i.sjtu.edu.cn';
const LOGIN_URL = `${CAMPUS_ORIGIN}/jaccountlogin`;
const TIMETABLE_URL = `${CAMPUS_ORIGIN}/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151`;

function semesterParams(semester: string): { xnm: string; xqm: string } {
  const parsed = semesterSchema.safeParse(semester);
  if (!parsed.success) throw new Error('学期格式无效');
  const [year, , term] = parsed.data.split('-');
  const termCodes: Record<string, string> = { '1': '3', '2': '12', '3': '16' };
  return { xnm: year!, xqm: termCodes[term!]! };
}

// 只用教务站点的受保护接口确认登录。空课表也表示验证成功，不同步或写入课程。
export function loginViaTeachingSite(sender: WebContents) {
  return openCampusLoginWindow({
    sender,
    title: '校园登录（jAccount）',
    url: LOGIN_URL,
    reached: (url) =>
      (url.startsWith('https://i.sjtu.edu.cn/') || url.startsWith('http://i.sjtu.edu.cn/')) &&
      !url.includes('/jaccountlogin'),
    probe: async () => {
      const payload = await requestTeachingSchedule(currentSemester());
      if (!z.object({ kbList: z.array(z.unknown()) }).safeParse(payload).success)
        throw new Error('教学信息服务网没有返回有效的登录结果');
      await flushCampusSession();
    },
  });
}

export async function requestTeachingSchedule(semester: string): Promise<unknown> {
  const { xnm, xqm } = semesterParams(semester);
  const body = new URLSearchParams({ xnm, xqm, kzlx: 'ck', xsdm: '' });
  const text = await campusRequest(await getCampusSession(), TIMETABLE_URL, {
    service: '教学信息服务网',
    loginError: '登录已失效，请重新登录',
    loginStatus: 901,
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      Referer: `${CAMPUS_ORIGIN}/kbcx/xskbcx_cxXsgrkbIndex.html?gnmkdm=N2151`,
    },
    body: body.toString(),
  });
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('教学信息服务网没有返回预期的数据，请重新登录后再试');
  }
}
