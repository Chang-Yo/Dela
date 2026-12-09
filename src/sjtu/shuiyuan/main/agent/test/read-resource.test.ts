import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../../../../modules/workspace/main/resources', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../modules/workspace/main/resources')>()),
  readWorkspaceResource: vi.fn(),
}));
vi.mock('../../../../../modules/workspace/main/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../modules/workspace/main/api')>()),
  workspaceFilePath: vi.fn(),
  entry: () => ({ kind: 'file' }),
}));
vi.mock('../../api', () => ({
  getShuiyuanTopic: vi.fn(),
  getShuiyuanState: () => ({ connected: true }),
}));
vi.mock('../../sources', () => ({
  shuiyuanTopicUrl: (id: number) => `https://shuiyuan.sjtu.edu.cn/t/topic/${id}`,
  shuiyuanPostsHtml: (posts: { cooked: string }[]) => posts.map((post) => post.cooked).join(''),
}));

import {
  readWorkspaceResource,
  resourceDomain,
  workspaceResourceResolver,
} from '../../../../../modules/workspace';
import { shuiyuanOnlineResourceResolver } from '../../resources';
import { registerResourceResolver } from '../../../../../core/capabilities/resources';
import { getShuiyuanTopic } from '../../api';

const readResourceTool = resourceDomain.commands.read_resource;
registerResourceResolver('workspace', workspaceResourceResolver);
registerResourceResolver('shuiyuan-online', shuiyuanOnlineResourceResolver);

const ref = { type: 'shuiyuan-online', id: 42 };
beforeEach(() => vi.resetAllMocks());

it('reads the forum and reports which floors are available', async () => {
  vi.mocked(getShuiyuanTopic).mockResolvedValue({
    title: '在线',
    posts: [{ id: 1, cooked: '<p>在线正文</p>' }],
    stream: [1, 2],
    lastPostedAt: null,
  } as never);
  const result = await readResourceTool.execute({ ref });
  expect(getShuiyuanTopic).toHaveBeenCalledExactlyOnceWith(42);
  expect(result).toMatchObject({
    title: '在线',
    freshness: { kind: 'realtime' },
    note: expect.stringContaining('1 of 2 posts'),
  });
});

it('reports a network error when the forum cannot be reached', async () => {
  vi.mocked(getShuiyuanTopic).mockRejectedValue(new Error('无法连接水源'));
  await expect(readResourceTool.execute({ ref })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
});

it('keeps workspace references on the local document read path', async () => {
  const workspaceRef = { type: 'workspace', id: '00000000-0000-4000-8000-000000000042' };
  vi.mocked(readWorkspaceResource).mockResolvedValue({
    title: '项目来源',
    format: 'html',
    text: '本地正文',
  });
  expect(await readResourceTool.execute({ ref: workspaceRef })).toMatchObject({ text: '本地正文' });
  expect(readWorkspaceResource).toHaveBeenCalledExactlyOnceWith(workspaceRef.id);
  expect(getShuiyuanTopic).not.toHaveBeenCalled();
});
