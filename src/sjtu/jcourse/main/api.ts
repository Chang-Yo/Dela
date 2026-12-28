import { z } from 'zod';
import {
  hasCredential,
  readCredential,
  removeCredential,
  writeCredential,
} from '../../../core/data/credentials';

export const jcourseCredential = 'jcourse-key';

export function hasJcourseKey() {
  return hasCredential(jcourseCredential);
}

export function disconnectJcourse() {
  removeCredential(jcourseCredential);
}

type RequestOptions = {
  key?: string;
  query?: Record<string, string | number | boolean | string[] | undefined>;
  method?: 'POST' | 'PUT' | 'DELETE';
  body?: object;
};

export async function jcourseRequest(
  path: string,
  { key, query, method, body }: RequestOptions = {},
): Promise<unknown> {
  const apiKey = key ?? readCredential(jcourseCredential);
  if (!apiKey) throw new Error('请先在 Dela「设置 › 账号与连接」中填写选课社区 API Key');
  const url = new URL(`https://course.sjtu.plus/api/${path}`);
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(name, item);
    } else {
      url.searchParams.set(name, String(typeof value === 'boolean' ? Number(value) : value));
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: method ?? 'GET',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new Error(
      method
        ? '连接选课社区时中断，请先检查操作结果，避免重复提交'
        : '无法连接选课社区，请检查网络后重试',
    );
  }
  if (response.status === 401) throw new Error('选课社区 API Key 无效或已过期，请重新创建');
  if (response.status === 403) throw new Error('选课社区拒绝访问，请检查账号权限');
  if (response.status === 429) throw new Error('已达到选课社区的请求限制，请稍后再试');
  if ([404, 405].includes(response.status) && method === 'POST' && path.endsWith('/enrollment')) {
    throw new Error(
      '选课社区不支持手动添加，请到 https://course.sjtu.plus/course/mine?type=enrolled 同步选课记录',
    );
  }
  if (!response.ok) throw new Error(`选课社区请求失败（HTTP ${response.status}）`);
  if (response.status === 204) return null;
  try {
    return await response.json();
  } catch {
    throw new Error('选课社区返回了无法识别的结果，请到官网核对');
  }
}

const userSchema = z.object({ id: z.int().positive(), username: z.string().min(1) });

export async function jcourseUser(key?: string) {
  const user = userSchema.safeParse(await jcourseRequest('auth/me', { key }));
  if (!user.success) throw new Error('无法验证选课社区账号，请检查 API Key');
  return user.data;
}

export async function connectJcourse(key: string) {
  await jcourseUser(key);
  writeCredential(jcourseCredential, key);
}
