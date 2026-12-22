// 远程工具的离线回归：路径还原。工具真的落到远端的判断需要真机，
// 在 operations.remote.test.ts，由 pnpm test:remote 运行。
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => process.cwd() },
}));

import { remoteBackend, remotePath } from '@dela-agent/platform/remote/operations';
import { remoteGrepTool, remoteLsTool } from '@dela-agent/harness/remote-tools';

it.each(['src', './src', '.', '/other/src'])('grep 按远程会话目录解析 %s', async (path) => {
  const backend = remoteBackend({ host: 'unused' });
  const search = vi.spyOn(backend, 'search').mockResolvedValue({ matches: [], truncated: false });
  const tool = await remoteGrepTool('/project', backend);
  await tool.execute!('grep-1', { pattern: 'hello', path }, undefined, undefined, {
    cwd: '/project',
  } as never);
  const expected = path === '/other/src' ? path : path === '.' ? '/project' : '/project/src';
  expect(search).toHaveBeenCalledWith(expect.objectContaining({ path: expected }), undefined);
});

describe('remotePath', () => {
  it('还原被 node:path 改写过的远端路径', () => {
    // 本机实测：Windows 上 node:path 会把远端相对路径解析成带盘符的本机路径，下面还原回去。
    expect(remotePath('E:\\root\\proj\\src\\a.ts')).toBe('/root/proj/src/a.ts');
    expect(remotePath('\\tmp\\x')).toBe('/tmp/x');
    expect(remotePath('/root/proj/')).toBe('/root/proj');
    expect(remotePath('/')).toBe('/');
    expect(remotePath('//root//a')).toBe('/root/a');
  });
});

it('ls 每次只取一次清单，沿用 Pi 的目录标记与数量限制', async () => {
  const backend = remoteBackend({ host: 'unused' });
  const listing = vi.spyOn(backend, 'listDirectory').mockResolvedValue([
    { name: 'b.txt', directory: false, size: 1, modifiedAt: 0 },
    { name: 'a', directory: true, size: 0, modifiedAt: 0 },
  ]);
  const tool = await remoteLsTool('/project', backend);
  const result = await tool.execute!('ls-1', { limit: 1 }, undefined, undefined, {
    cwd: '/project',
  } as never);
  expect(result.content).toEqual([{ type: 'text', text: expect.stringMatching(/^a\/\n/) }]);
  expect(result.details).toMatchObject({ entryLimitReached: 1 });
  expect(listing).toHaveBeenCalledExactlyOnceWith('/project', undefined);
  listing.mockResolvedValue([]);
  const empty = await tool.execute!('ls-2', { path: 'sub' }, undefined, undefined, {
    cwd: '/project',
  } as never);
  expect(empty.content).toEqual([{ type: 'text', text: '(empty directory)' }]);
  expect(listing).toHaveBeenLastCalledWith('/project/sub', undefined);
  expect(listing).toHaveBeenCalledTimes(2);
});
