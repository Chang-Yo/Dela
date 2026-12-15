import type { WebContents } from 'electron';
import { z } from 'zod';
import { currentSemester } from '../contract';
import {
  campusRequest,
  flushCampusSession,
  getCampusSession,
  openCampusLoginWindow,
} from './session';
import { LOGIN_URL, scheduleRequest } from './teaching-site';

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
  const { url, options } = scheduleRequest(semester);
  const text = await campusRequest(await getCampusSession(), url, options);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('教学信息服务网没有返回预期的数据，请重新登录后再试');
  }
}
