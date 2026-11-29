import { expect, it } from 'vitest';
import { articleKey, parseNoticeList } from '../parse';

const origin = 'https://seiee.sjtu.edu.cn';
const url = `${origin}/index/tzgg.htm`;

it('解析 VSB 列表：标题取 title 属性、日期在链接之外、地址转为绝对', () => {
  const li = (id: number, title: string, date: string) =>
    `<li><span class="date">${date}</span><a href="/info/1/${id}.htm" title="${title}">${title.slice(0, 2)}…</a></li>`;
  const items = parseNoticeList(
    `<div class="ny_right_con"><ul class="Newslist">${li(5678, '期末考试安排', '2026-11-20') + li(5677, '选课通知', '2026.11.18') + li(5676, '讲座预告', '2026/11/15')}</ul></div>`,
    url,
  );
  expect(items.map((item) => item.key)).toEqual(['5678', '5677', '5676']);
  expect(items[0]).toEqual({
    key: '5678',
    title: '期末考试安排',
    url: `${origin}/info/1/5678.htm`,
    createdAt: '2026-11-19T16:00:00.000Z',
  });
  expect(items[1]!.createdAt).toBe('2026-11-17T16:00:00.000Z');
  expect(items[2]!.createdAt).toBe('2026-11-14T16:00:00.000Z');
});

it('解析表格模板与年月日格式', () => {
  const tr = (id: number) =>
    `<tr><td><a href="notice/${id}.html">通知 ${id}</a></td><td>2026年11月15日</td></tr>`;
  const items = parseNoticeList(
    `<table><tr><th>标题</th><th>日期</th></tr>${tr(1) + tr(2) + tr(3)}</table>`,
    url,
  );
  expect(items).toHaveLength(3);
  expect(items[0]).toMatchObject({
    title: '通知 1',
    url: `${origin}/index/notice/1.html`,
    createdAt: '2026-11-14T16:00:00.000Z',
  });
});

it('解析 div 卡片模板，并在多列表时选中条目最多的公告列表', () => {
  const nav =
    '<ul class="menu"><li><a href="/a.htm">学院概况</a></li><li><a href="/b.htm">师资</a></li></ul>';
  const card = (id: number) =>
    `<div class="item"><a class="t" href="/show/${id}.jsp?wbnewsid=${id}">动态 ${id}</a><div class="date">2026-10-09</div></div>`;
  const items = parseNoticeList(
    `${nav}<div class="news-list">${card(21) + card(22) + card(23) + card(24)}</div>`,
    url,
  );
  expect(items.map((item) => item.key)).toEqual(['21', '22', '23', '24']);
  expect(items[0]!.url).toBe(`${origin}/show/21.jsp?wbnewsid=21`);
});

it('保留指向外站的公告，键回退为链接哈希', () => {
  const row = (href: string, id: number) =>
    `<li><a href="${href}">外链 ${id}</a><span>2026-11-01</span></li>`;
  const items = parseNoticeList(
    `<ul>${row('https://mp.weixin.qq.com/s/abc', 1) + row('/info/2.htm', 2) + row('/info/3.htm', 3)}</ul>`,
    url,
  );
  expect(items[0]!.url).toBe('https://mp.weixin.qq.com/s/abc');
  expect(items[0]!.key).toMatch(/^[0-9a-f]{16}$/);
});

it('无法识别列表时抛出，不静默返回空', () => {
  expect(() => parseNoticeList('<html><body><p>页面维护中</p></body></html>', url)).toThrow(
    '未能识别通知列表',
  );
});

it('articleKey 依次取 wbnewsid、数字文件名、链接哈希', () => {
  expect(articleKey(`${origin}/x?wbnewsid=99`)).toBe('99');
  expect(articleKey(`${origin}/info/1/123.htm`)).toBe('123');
  expect(articleKey('https://mp.weixin.qq.com/s/abc')).toMatch(/^[0-9a-f]{16}$/);
});
