import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '../../../../core/test/host-mock';

vi.mock('../../../../modules/todo', () => ({
  getTodoState: () => ({ items: [], sources: [], syncing: false }),
  todoSyncedAt: () => null,
  todoSyncError: () => null,
  todoNotifications: () => [],
  onTaskNotice: vi.fn(),
  onTodoChange: vi.fn(),
  markTodoRead: vi.fn(),
}));
vi.mock('../../../../modules/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../modules/notifications')>()),
  systemNotifyItem: vi.fn(),
}));

import { notificationsModule, systemNotifyItem } from '../../../../modules/notifications';
import { noticeSchema } from '../../data/schema';
import { addFeed, listFeeds, refreshNotices, removeFeed } from '../notice';

let db: Database.Database;
const request = vi.fn<typeof fetch>();
const origin = 'https://a.sjtu.edu.cn';
const url = `${origin}/list.htm`;

const li = (id: number, date = '2026-11-20') =>
  `<li><span class="date">${date}</span><a href="/info/1/${id}.htm" title="通知 ${id}">通知 ${id}</a></li>`;
const list = (rows: string) =>
  `<html><head><title>某学院 通知公告</title></head><body><ul class="news">${rows}</ul></body></html>`;
const page = (html: string, etag = '"v1"') => new Response(html, { headers: { ETag: etag } });
const ids = () => db.prepare('SELECT id FROM notifications ORDER BY id').all();

beforeEach(() => {
  vi.clearAllMocks();
  request.mockReset();
  vi.stubGlobal('fetch', request);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-29T04:00:00Z'));
  db = new Database(':memory:');
  db.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  for (const table of notificationsModule.schema!.tables) db.exec(table);
  for (const table of noticeSchema.tables) db.exec(table);
  provideTestHostPorts({ database: () => db });
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('添加来源：抓取列表、导入基线、记录标题，且不弹系统提醒', async () => {
  request.mockResolvedValueOnce(page(list(li(1) + li(2) + li(3))));
  expect(await addFeed(url)).toHaveLength(1);
  expect(ids()).toEqual([{ id: 'notice:1:1' }, { id: 'notice:1:2' }, { id: 'notice:1:3' }]);
  expect(systemNotifyItem).not.toHaveBeenCalled();
  expect(listFeeds()[0]).toMatchObject({ id: 1, title: '某学院 通知公告', url });
});

it('两个月前的历史不导入但记入基线，此后新增才提醒；304 不改动数据', async () => {
  request.mockResolvedValueOnce(
    page(list(li(10, '2026-11-20') + li(11, '2026-08-01') + li(12, '2026-11-18'))),
  );
  await addFeed(url);
  expect(ids()).toEqual([{ id: 'notice:1:10' }, { id: 'notice:1:12' }]);
  expect(systemNotifyItem).not.toHaveBeenCalled();

  request.mockResolvedValueOnce(page(list(li(13, '2026-11-29') + li(10) + li(12)), '"v2"'));
  await refreshNotices(true);
  expect(ids()).toEqual([{ id: 'notice:1:10' }, { id: 'notice:1:12' }, { id: 'notice:1:13' }]);
  expect(systemNotifyItem).toHaveBeenCalledTimes(1);

  request.mockResolvedValueOnce(new Response(null, { status: 304 }));
  await refreshNotices(true);
  expect(request.mock.calls[2]![1]!.headers).toMatchObject({ 'If-None-Match': '"v2"' });
  expect(ids()).toHaveLength(3);
});

it('移除来源：连同它的通知一起删除', async () => {
  request.mockResolvedValueOnce(page(list(li(1) + li(2) + li(3))));
  await addFeed(url);
  expect(removeFeed(1)).toEqual([]);
  expect(listFeeds()).toEqual([]);
  expect(ids()).toEqual([]);
});

it('拒绝重复订阅与非列表页', async () => {
  request.mockResolvedValueOnce(page(list(li(1) + li(2) + li(3))));
  await addFeed(url);
  await expect(addFeed(url)).rejects.toThrow('已订阅');
  request.mockResolvedValueOnce(page('<html><body><p>维护中</p></body></html>'));
  await expect(addFeed(`${origin}/broken.htm`)).rejects.toThrow('未能识别');
  expect(listFeeds()).toHaveLength(1);
});
