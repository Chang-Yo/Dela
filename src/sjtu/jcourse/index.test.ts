import { afterEach, expect, it, vi } from 'vitest';
import { jcourseModule } from './index';
import { jcourseCredential, jcourseUser } from './main/api';

const credentials = vi.hoisted(() => new Map<string, string>());
vi.mock('@dela/platform/data/credentials', () => ({
  hasCredential: (name: string) => credentials.has(name),
  readCredential: (name: string) => credentials.get(name) ?? null,
  writeCredential: (name: string, value: string) => credentials.set(name, value),
  removeCredential: (name: string) => credentials.delete(name),
}));
vi.mock('../../modules/settings', () => ({ registerSettingsSearch: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

it('选课社区密钥能独立连接、更换、断开和重连', async () => {
  const ipc = jcourseModule.ipc!;
  vi.stubGlobal('fetch', async () => Response.json({ id: 1, username: 'student' }));
  expect(ipc.call('configured', undefined)).toBe(false);
  await ipc.call('connect', ' first ');
  expect(ipc.call('configured', undefined)).toBe(true);
  expect(credentials.get(jcourseCredential)).toBe('first');

  await ipc.call('connect', 'second');
  expect(credentials.get(jcourseCredential)).toBe('second');

  await ipc.call('disconnect', undefined);
  expect(ipc.call('configured', undefined)).toBe(false);
  await expect(jcourseUser()).rejects.toThrow();
  await ipc.call('connect', 'third');
  expect(credentials.get(jcourseCredential)).toBe('third');
});
