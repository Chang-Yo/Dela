import { load } from 'cheerio';
import type { JwcListItem } from './jwc';

export const medicalOrigin = 'https://www.shsmu.edu.cn';

export function parseMedicalList(html: string, pageUrl: string) {
  const $ = load(html);
  const items: JwcListItem[] = [];
  $('.ny-right ul > li > a').each((_index, element) => {
    const link = $(element);
    const url = new URL(link.attr('href') ?? '', pageUrl);
    const articleId = /^\/jwc\/info\/\d+\/(\d+)\.htm$/.exec(url.pathname)?.[1];
    const date = link.children('div').first();
    const year = date.find('span').text().trim();
    const parts = /^(\d{1,2})\/(\d{1,2})$/.exec(date.find('p').text().trim());
    const summary = link.children('div').eq(1);
    const title = summary.find('h3').text().trim();
    if (url.origin !== medicalOrigin || !articleId || !title || !/^\d{4}$/.test(year) || !parts)
      throw new Error('医学院教务处通知列表内容不完整');
    const day = [year, parts[1]!.padStart(2, '0'), parts[2]!.padStart(2, '0')].join('-');
    items.push({
      id: 'shsmu-jwc:' + articleId,
      source: 'shsmu-jwc',
      href: { kind: 'shsmu-jwc', url: url.href },
      title,
      body: summary.find('p.l2').text().trim(),
      createdAt: new Date(day + 'T00:00:00+08:00').toISOString(),
    });
  });
  if (!items.length) throw new Error('未能读取医学院教务处通知列表');
  const next = $('.p_next a').attr('href');
  return { items, next: next ? new URL(next, pageUrl).href : null };
}
