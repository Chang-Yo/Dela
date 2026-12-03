import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '../../../../core/test/host-mock';

vi.mock('electron', () => ({ app: { isPackaged: true }, dialog: { showSaveDialog: vi.fn() } }));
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
vi.mock('node:fs/promises', () => ({ writeFile: vi.fn() }));

import { registerNoticeSource, publishNotificationState } from '../../../../modules/notifications';
import { parseMedicalList, medicalOrigin } from '../medical';
import { jwcContract } from '../../contract';
import { app, dialog } from 'electron';
import { writeFile } from 'node:fs/promises';
import { notificationsModule, systemNotifyItem } from '../../../../modules/notifications';
import {
  medicalNoticeSource,
  parseJwcList,
  refreshJwc,
  getJwcNotice,
  getJwcCaptcha,
  downloadJwcAttachment,
} from '../jwc';

let db: Database.Database;
const request = vi.fn<typeof fetch>();
const setMedicalNoticesEnabled = (enabled: boolean) =>
  notificationsModule.ipc!.call('setSourceEnabled', { source: 'shsmu-jwc', enabled });
const origin = 'https://jwc.sjtu.edu.cn';
const row = (id: number, day = '28', month = '2026.10', dynamic = false) =>
  `<li><div class="sj"><h2>${day}</h2><p>${month}</p></div><div class="wz"><a href="${dynamic ? `/content.jsp?urltype=news.NewsContentUrl&wbnewsid=${id}` : `/info/1222/${id}.htm`}"><h2>通知 ${id}</h2></a><p>摘要 &amp; 内容</p></div></li>`;
const list = (rows: string, next = '') =>
  `<div class="ny_right_con"><div class="Newslist"><ul>${rows}</ul></div></div>${next ? `<span class="p_next"><a href="${next}">下页</a></span>` : ''}`;
const page = (html: string) => new Response(html, { headers: { ETag: '"v1"' } });

beforeEach(() => {
  registerNoticeSource(medicalNoticeSource);
  vi.clearAllMocks();
  request.mockReset();
  vi.stubGlobal('fetch', request);
  vi.stubEnv('DELA_DEV_URL', '');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-02T04:00:00Z'));
  Object.defineProperty(app, 'isPackaged', { value: true, configurable: true });
  db = new Database(':memory:');
  db.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  for (const table of notificationsModule.schema!.tables) db.exec(table);
  provideTestHostPorts({ database: () => db });
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('识别两种文章地址、日期、摘要与真实下页地址', () => {
  const result = parseJwcList(
    list(row(1) + row(2, '28', '2026.10', true), 'mxxsdtz/98.htm'),
    `${origin}/index/mxxsdtz.htm`,
  );
  expect(result.items.map((item) => item.id)).toEqual(['jwc:1', 'jwc:2']);
  expect(result.items[0]).toMatchObject({
    createdAt: '2026-10-27T16:00:00.000Z',
    body: '摘要 & 内容',
  });
  expect(result.next).toBe(`${origin}/index/mxxsdtz/98.htm`);
  expect(() => parseJwcList('<html>维护中</html>', origin)).toThrow('未能读取');
});

it('学校列表中的公众号外链沿用学校文章 ID，不阻断其他通知', () => {
  const html =
    list(row(3).replace('/info/1222/3.htm', 'https://mp.weixin.qq.com/s/example')) +
    `<script>_showDynClickBatch(['dynclicks_u9_3'],[3],"wbnews",1707467176)</script>`;
  expect(parseJwcList(html, origin).items[0]).toMatchObject({
    id: 'jwc:3',
    href: { kind: 'jwc', url: 'https://mp.weixin.qq.com/s/example' },
  });
});

it('首次导入历史不提醒，此后同日新增文章仅收集一次，304 不清除数据', async () => {
  request.mockResolvedValueOnce(page(list(row(1))));
  await refreshJwc(true);
  expect(db.prepare('SELECT * FROM notifications').all()).toHaveLength(1);
  expect(systemNotifyItem).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(page(list(row(2) + row(1))));
  await refreshJwc(true);
  expect(db.prepare('SELECT id FROM notifications ORDER BY id').all()).toEqual([
    { id: 'jwc:1' },
    { id: 'jwc:2' },
  ]);
  expect(systemNotifyItem).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce(new Response(null, { status: 304 }));
  await refreshJwc(true);
  expect(request.mock.calls[2]![1]!.headers).toMatchObject({ 'If-None-Match': '"v1"' });
  expect(db.prepare('SELECT id FROM notifications').all()).toHaveLength(2);
  await refreshJwc();
  expect(request).toHaveBeenCalledTimes(3);
});

it.each([true, false])('首次导入近两个月通知且不提醒（正式版：%s）', async (isPackaged) => {
  Object.defineProperty(app, 'isPackaged', { value: isPackaged });
  vi.stubEnv('DELA_DEV_URL', isPackaged ? '' : 'http://127.0.0.1:5173');
  request
    .mockResolvedValueOnce(page(list(row(10), 'mxxsdtz/98.htm')))
    .mockResolvedValueOnce(page(list(row(9, '02', '2026.09') + row(8, '01', '2026.09'), '97.htm')));
  await refreshJwc(true);
  expect(db.prepare('SELECT id FROM notifications ORDER BY id').all()).toEqual([
    { id: 'jwc:10' },
    { id: 'jwc:9' },
  ]);
  expect(request).toHaveBeenCalledTimes(2);
  expect(systemNotifyItem).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(new Response(null, { status: 304 }));
  await refreshJwc(true);
  expect(request).toHaveBeenCalledTimes(3);
});

it('北京时间刚跨日时按当地日期保留两个月前当天的通知', async () => {
  vi.setSystemTime(new Date('2026-11-01T16:30:00Z'));
  request.mockResolvedValueOnce(page(list(row(9, '02', '2026.09') + row(8, '01', '2026.09'))));
  await refreshJwc(true);
  expect(db.prepare('SELECT id FROM notifications').all()).toEqual([{ id: 'jwc:9' }]);
  expect(systemNotifyItem).not.toHaveBeenCalled();
});

it('列表读取失败不推进基线，下次成功仍可发现新增', async () => {
  request.mockResolvedValueOnce(page(list(row(1))));
  await refreshJwc(true);
  const before = db.prepare('SELECT value FROM workspace_settings').get();
  request.mockResolvedValueOnce(page('<h1>服务不可用</h1>'));
  await refreshJwc(true);
  expect(db.prepare('SELECT value FROM workspace_settings').get()).toEqual(before);
  expect(db.prepare('SELECT error FROM notification_refreshes').get()).toMatchObject({
    error: '未能读取教务处通知列表',
  });
});

it('保留正文表格图片、识别附件，并在同一会话提交验证码后保存真实文件', async () => {
  db.prepare(
    'INSERT INTO notifications (id, source, account_key, title, created_at, href) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    'jwc:991',
    'jwc',
    'students',
    '通知',
    '2026-10-28',
    JSON.stringify({ kind: 'jwc', url: `${origin}/info/1222/991.htm` }),
  );
  request.mockResolvedValueOnce(
    page(
      '<div class="v_news_content"><table><tr><td>考试</td></tr></table><img src="/image.png"></div><div class="Newslist2"><a href="/system/_content/download.jsp?wbfileid=ABC">说明.pdf</a></div>',
    ),
  );
  const notice = await getJwcNotice('jwc:991');
  expect(notice.html).toContain('<table>');
  expect(notice.html).toContain('/image.png');
  expect(notice.attachments[0]).toMatchObject({ id: 'ABC', name: '说明.pdf' });
  request
    .mockResolvedValueOnce(
      new Response('验证码页面', {
        headers: { 'Set-Cookie': 'JSESSIONID=test-session; Path=/; HttpOnly' },
      }),
    )
    .mockResolvedValueOnce(
      new Response(new Uint8Array([255, 216, 255]), { headers: { 'Content-Type': 'image/jpeg' } }),
    );
  const captcha = await getJwcCaptcha('jwc:991', 'ABC');
  expect(captcha.image).toContain('data:image/jpeg;base64,');
  request.mockResolvedValueOnce(
    new Response('<h1>验证码错误</h1>', { headers: { 'Content-Type': 'text/html' } }),
  );
  expect(await downloadJwcAttachment(captcha.token, '0000')).toEqual({ status: 'invalid-code' });
  expect(dialog.showSaveDialog).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(
    new Response('%PDF-1.7\n%%EOF', {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename=guide.pdf',
      },
    }),
  );
  vi.mocked(dialog.showSaveDialog).mockResolvedValue({ canceled: false, filePath: 'saved.pdf' });
  expect(await downloadJwcAttachment(captcha.token, '1234')).toEqual({ status: 'saved' });
  expect(request.mock.calls.at(-1)![0]!.toString()).toContain('codeValue=1234');
  expect(request.mock.calls.at(-1)![1]!.headers).toMatchObject({
    Cookie: 'JSESSIONID=test-session',
  });
  expect(writeFile).toHaveBeenCalledWith('saved.pdf', Buffer.from('%PDF-1.7\n%%EOF'));
});

it('读取医学院正文外的附件，并在医学院站点获取和提交验证码', async () => {
  const id = 'shsmu-jwc:3397';
  const url = medicalOrigin + '/jwc/info/1060/3397.htm';
  const path =
    '/system/_content/download.jsp?urltype=news.DownloadAttachUrl&owner=2094079706&wbfileid=18113895';
  const name = '遴选面试名单_公示通知.docx';
  db.prepare(
    'INSERT INTO notifications (id, source, account_key, title, created_at, href) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, 'shsmu-jwc', 'students', '面试名单公示通知', '2026-10-21', JSON.stringify({ url }));
  request.mockResolvedValueOnce(
    page(
      `<div class="art-body d"><div id="vsb_content"><div class="v_news_content">详见附件</div></div>
     <ul><li>附件【<a href="${path}">${name}</a>】</li>
     <li><a href="https://example.org${path}">站外链接</a></li></ul></div>`,
    ),
  );
  const attachmentUrl = medicalOrigin + path;
  expect((await getJwcNotice(id)).attachments).toEqual([
    { id: '18113895', name, url: attachmentUrl },
  ]);
  const { noticeId, attachmentId } = jwcContract.procedures.captcha.input.parse({
    noticeId: id,
    attachmentId: '18113895',
  });
  request
    .mockResolvedValueOnce(
      new Response('验证码页面', { headers: { 'Set-Cookie': 'JSESSIONID=medical; Path=/' } }),
    )
    .mockResolvedValueOnce(
      new Response(new Uint8Array([255, 216, 255]), { headers: { 'Content-Type': 'image/jpeg' } }),
    );
  const captcha = await getJwcCaptcha(noticeId, attachmentId);
  expect(new URL(String(request.mock.calls.at(-1)![0])).origin).toBe(medicalOrigin);
  expect(request.mock.calls.at(-1)![1]?.headers).toMatchObject({
    Cookie: 'JSESSIONID=medical',
    Referer: attachmentUrl,
  });
  const file = Buffer.from('test document');
  request.mockResolvedValueOnce(
    new Response(file, { headers: { 'Content-Disposition': 'attachment' } }),
  );
  vi.mocked(dialog.showSaveDialog).mockResolvedValue({
    canceled: false,
    filePath: 'selected.docx',
  });
  expect(await downloadJwcAttachment(captcha.token, '1234')).toEqual({ status: 'saved' });
  expect(String(request.mock.calls.at(-1)![0])).toBe(attachmentUrl + '&codeValue=1234');
  expect(dialog.showSaveDialog).toHaveBeenCalledWith({ defaultPath: name });
  expect(writeFile).toHaveBeenCalledWith('selected.docx', file);
});

const medicalList = (id: number) =>
  '<div class="ny-right"><ul><li><a href="../info/1060/' +
  id +
  '.htm"><div><p>10/28</p><span>2026</span></div><div><h3>医学院公告</h3><p class="l2">摘要</p></div></a></li></ul></div>';

it('医学院订阅控制请求并独立保留两处同编号通知和已读状态', async () => {
  expect(publishNotificationState().sourceEnabled['shsmu-jwc']).toBe(false);
  await refreshJwc(true, 'shsmu-jwc');
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(page(list(row(1))));
  await refreshJwc(true);
  setMedicalNoticesEnabled(true);
  expect(medicalNoticeSource.account()).toBe('students');
  request.mockResolvedValueOnce(page(medicalList(1)));
  await refreshJwc(false, 'shsmu-jwc');
  expect(request.mock.calls[1]?.[0]).toBe('https://www.shsmu.edu.cn/jwc/index/jwgg.htm');
  expect(request.mock.calls[1]?.[1]?.headers).toEqual({});
  expect(systemNotifyItem).not.toHaveBeenCalled();
  const ids = db.prepare('SELECT id FROM notifications ORDER BY id');
  expect(ids.all()).toEqual([{ id: 'jwc:1' }, { id: 'shsmu-jwc:1' }]);
  const target = medicalNoticeSource.link({}, 'shsmu-jwc:1');
  expect(target?.target).toEqual({ page: 'jwc', noticeId: 'shsmu-jwc:1' });
  request.mockResolvedValueOnce(page('<div class="v_news_content">医学院正文</div>'));
  expect(await getJwcNotice('shsmu-jwc:1')).toMatchObject({
    title: '医学院公告',
    html: '医学院正文',
    attachments: [],
  });
  db.prepare("UPDATE notifications SET read_at = created_at WHERE id = 'shsmu-jwc:1'").run();
  setMedicalNoticesEnabled(false);
  expect(publishNotificationState().items).toHaveLength(0);
  setMedicalNoticesEnabled(true);
  expect(publishNotificationState().items.map((item) => item.id)).toEqual(['shsmu-jwc:1']);
  request.mockResolvedValueOnce(page(medicalList(1)));
  await refreshJwc(true, 'shsmu-jwc');
  expect(db.prepare('SELECT id FROM notifications WHERE read_at IS NULL').all()).toEqual([
    { id: 'jwc:1' },
  ]);
});

it('取消医学院订阅时，进行中的刷新不会写入或弹出新通知', async () => {
  setMedicalNoticesEnabled(true);
  request.mockImplementationOnce(async () => {
    setMedicalNoticesEnabled(false);
    return page(medicalList(2));
  });
  await refreshJwc(true, 'shsmu-jwc');
  expect(db.prepare('SELECT * FROM notifications').all()).toEqual([]);
  expect(systemNotifyItem).not.toHaveBeenCalled();
});

it('医学院列表只接受本校教务正文链接，下一页相对于当前列表解析', () => {
  const url = 'https://www.shsmu.edu.cn/jwc/index/jwgg.htm';
  const html = medicalList(7) + '<span class="p_next"><a href="jwgg/92.htm">下页</a></span>';
  expect(parseMedicalList(html, url).next).toBe('https://www.shsmu.edu.cn/jwc/index/jwgg/92.htm');
  expect(() =>
    parseMedicalList(html.replace('../info', 'https://example.org/jwc/info'), url),
  ).toThrow('不完整');
});
