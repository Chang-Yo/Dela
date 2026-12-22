import { expect, it } from 'vitest';
import { editLineCounts, parseReadOutput, parseWebSearch } from '../tool-output';

it('搜索来源只对常规 HTTPS 域名请求图标，图标地址不含结果页路径和查询参数', () => {
  const urls = [
    'https://www.example.com/posts/42?q=hello#top',
    'http://example.com/',
    'https://127.0.0.1/',
    'https://localhost/',
    'https://app.local/',
    'https://example.com:8443/',
  ];
  const results = [...urls, 'javascript:alert(1)', 'https://'].map((url) => ({
    url,
    title: '',
    snippet: '',
  }));
  const search = parseWebSearch(JSON.stringify({ query: 'hello', results }))!;
  expect(search.results.map((item) => item.url)).toEqual(urls);
  expect(search.results[0]?.iconUrls).toEqual([
    'https://www.example.com/favicon.ico',
    'https://www.example.com/img/favicon.png',
  ]);
  expect(search.results.slice(1).flatMap((item) => item.iconUrls)).toEqual([]);
});

it('edit 只统计真正变动的行，首尾相同的行不计', () => {
  expect(editLineCounts([{ oldText: 'a\nb\nc\nd\ne', newText: 'a\nb\nX\nd\ne' }])).toEqual({
    added: 1,
    deleted: 1,
  });
  expect(editLineCounts([{ oldText: '', newText: 'x\ny' }])).toEqual({ added: 2, deleted: 0 });
  expect(editLineCounts([{ oldText: 'x\ny', newText: 'x' }])).toEqual({ added: 0, deleted: 1 });
});

it('read 拆出 Pi 追加在尾部的截断提示，并还原行范围', () => {
  const truncated = parseReadOutput('a\nb\n\n[Showing lines 1-2 of 90. Use offset=3 to continue.]');
  expect(truncated.body).toBe('a\nb');
  expect(truncated.range).toEqual({ from: 1, to: 2, total: 90 });
  const limited = parseReadOutput('a\nb\n\n[8 more lines in file. Use offset=13 to continue.]', 11);
  expect(limited.range).toEqual({ from: 11, to: 12, total: 20 });
  expect(parseReadOutput('a\nb').range).toBeUndefined();
});
