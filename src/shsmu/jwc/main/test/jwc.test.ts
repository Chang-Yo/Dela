import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../modules/notifications', () => ({
  insertNotificationIfAbsent: vi.fn(),
  saveNotificationRefresh: vi.fn(),
  storedNotice: vi.fn(),
  systemNotifyItem: vi.fn(),
}));

import { parseShsmuJwcList } from '../jwc';

const list = (rows: string) => `<div class="ny-right"><ul>${rows}</ul></div>`;
const row = (id: number, title: string, day: string, month: string, year: string) =>
  `<li><a href="../info/1060/${id}.htm"><div><div><p>${month}/${day}</p><span>${year}</span></div></div><div><h3>${title}</h3><p class="l2">摘要 ${id}</p></div></a></li>`;

describe('parseShsmuJwcList', () => {
  it('reads title, date and summary from the SHSMU notice list', () => {
    const page = parseShsmuJwcList(
      list(row(3398, '节假日课程调整通知', '06', '11', '2026')),
      'https://www.shsmu.edu.cn/jwc/index/jwgg.htm',
    );
    expect(page.items).toEqual([
      {
        id: 'shsmu-jwc:3398',
        title: '节假日课程调整通知',
        summary: '摘要 3398',
        publishedAt: '2026-11-05T16:00:00.000Z',
        url: 'https://www.shsmu.edu.cn/jwc/info/1060/3398.htm',
      },
    ]);
  });

  it('rejects a list with no readable notices', () => {
    expect(() =>
      parseShsmuJwcList(
        '<div class="ny-right"></div>',
        'https://www.shsmu.edu.cn/jwc/index/jwgg.htm',
      ),
    ).toThrow('未能读取交医教务处通知列表');
  });

  it('rejects notices outside the SHSMU site', () => {
    expect(() =>
      parseShsmuJwcList(
        list(row(1, '外部通知', '01', '09', '2026').replace('../info', 'https://example.com/info')),
        'https://www.shsmu.edu.cn/jwc/index/jwgg.htm',
      ),
    ).toThrow('交医教务处通知列表内容不完整');
  });
});
