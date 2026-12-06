// 院系通知列表的通用解析：按“同级行各带一个标题链接与一个日期”的共性推断列表容器，
// 不针对任何单一院系写死选择器，以兼容各部处不同的页面模板。
import { createHash } from 'node:crypto';
import { load, type CheerioAPI } from 'cheerio';

type Selection = ReturnType<CheerioAPI>;

export interface NoticeListItem {
  key: string;
  title: string;
  url: string;
  createdAt: string;
}

const DATE = /(\d{4})\s*[.\-/年]\s*(\d{1,2})\s*[.\-/月]\s*(\d{1,2})\s*日?/;
const MIN_ROWS = 3;

function parseDate(text: string): string | null {
  const match = text.match(DATE);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  const pad = (value: number) => String(value).padStart(2, '0');
  return new Date(`${year}-${pad(month)}-${pad(day)}T00:00:00+08:00`).toISOString();
}

export function articleKey(url: string): string {
  const target = new URL(url);
  const param = target.searchParams.get('wbnewsid') ?? target.searchParams.get('id');
  if (param && /^\d+$/.test(param)) return param;
  const numeric = target.pathname.match(/\/(\d+)\.(?:s?html?|jsp|aspx?|php)$/i);
  if (numeric) return numeric[1]!;
  return createHash('sha1').update(target.href).digest('hex').slice(0, 16);
}

function rowItem($: CheerioAPI, row: Selection, pageUrl: string): NoticeListItem | null {
  let title = '';
  let href = '';
  row.find('a[href]').each((_, anchor) => {
    const link = $(anchor);
    const target = link.attr('href') ?? '';
    if (!target || target.startsWith('#') || /^javascript:/i.test(target)) return;
    const text = (link.attr('title') ?? '').trim() || link.text().trim();
    if (text.length >= 2 && text.length > title.length) {
      title = text;
      href = target;
    }
  });
  if (!title) return null;
  let url: URL;
  try {
    url = new URL(href, pageUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const outside = row.clone();
  outside.find('a').remove();
  const createdAt = parseDate(outside.text()) ?? parseDate(row.text());
  if (!createdAt) return null;
  return { key: articleKey(url.href), title, url: url.href, createdAt };
}

export function parseNoticeList(html: string, pageUrl: string): NoticeListItem[] {
  const $ = load(html);
  let best: NoticeListItem[] = [];
  $('ul, ol, tbody, table, div, dl').each((_, container) => {
    const rows: NoticeListItem[] = [];
    const seen = new Set<string>();
    $(container)
      .children()
      .each((__, child) => {
        const item = rowItem($, $(child), pageUrl);
        if (item && !seen.has(item.key)) {
          seen.add(item.key);
          rows.push(item);
        }
      });
    if (rows.length > best.length) best = rows;
  });
  if (best.length < MIN_ROWS)
    throw new Error('未能识别通知列表，请确认链接指向院系的通知公告列表页');
  return best;
}

export function pageTitle(html: string): string {
  return load(html)('title').first().text().trim();
}
