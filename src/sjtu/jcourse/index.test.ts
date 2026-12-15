import { afterEach, expect, it, vi } from 'vitest';
import { setGlobalSkillEnabled } from '../../core/capabilities/skills';
import { jcourseModule } from './index';
import { jcourseCredential, jcourseUser } from './main/api';

const credentials = vi.hoisted(() => new Map<string, string>());
vi.mock('../../core/data/credentials', () => ({
  hasCredential: (name: string) => credentials.has(name),
  readCredential: (name: string) => credentials.get(name) ?? null,
  writeCredential: (name: string, value: string) => credentials.set(name, value),
  removeCredential: (name: string) => credentials.delete(name),
}));
vi.mock('../../core/capabilities/skills', () => ({ setGlobalSkillEnabled: vi.fn() }));
vi.mock('../../modules/settings', () => ({ registerSettingsSearch: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

it('跳过引导后能补填、换密钥、断开和重连，换密钥时保留技能开关', async () => {
  const ipc = jcourseModule.ipc!;
  vi.stubGlobal('fetch', async () => Response.json({ id: 1, username: 'student' }));
  expect(ipc.call('configured', undefined)).toBe(false);
  await ipc.call('connect', ' first ');
  expect(ipc.call('configured', undefined)).toBe(true);
  expect(credentials.get(jcourseCredential)).toBe('first');
  expect(setGlobalSkillEnabled).toHaveBeenCalledWith('jcourse', true);

  await ipc.call('connect', 'second');
  expect(credentials.get(jcourseCredential)).toBe('second');
  expect(setGlobalSkillEnabled).toHaveBeenCalledTimes(1);

  await ipc.call('disconnect', undefined);
  expect(ipc.call('configured', undefined)).toBe(false);
  expect(setGlobalSkillEnabled).toHaveBeenLastCalledWith('jcourse', false);
  await expect(jcourseUser()).rejects.toThrow();
  await ipc.call('connect', 'third');
  expect(setGlobalSkillEnabled).toHaveBeenLastCalledWith('jcourse', true);
});
