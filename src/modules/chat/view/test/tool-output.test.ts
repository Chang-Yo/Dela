import { expect, it } from 'vitest';
import { editStat, parseReadOutput, parseWebSearch } from '../tool-output';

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

it('编辑只取已应用的差异，保留两个修改之间的相同行', () => {
  const step = { id: 'a', name: 'edit', input: {}, finishedAt: 1 };
  const patch = '--- a\n+++ a\n@@ -1,3 +1,3 @@\n-a\n+b\n keep\n-c\n+d\n';
  const output = { text: '', details: { patch } };
  expect(editStat({ ...step, output })).toEqual({ added: 2, deleted: 2 });
  expect(editStat({ ...step, output: { ...output, isError: true } })).toBeNull();
  expect(editStat(step)).toBeNull();
});

it('read 拆出 Pi 追加在尾部的截断提示，并还原行范围', () => {
  const truncated = parseReadOutput('a\nb\n\n[Showing lines 1-2 of 90. Use offset=3 to continue.]');
  expect(truncated.body).toBe('a\nb');
  expect(truncated.range).toEqual({ from: 1, to: 2, total: 90 });
  const limited = parseReadOutput('a\nb\n\n[8 more lines in file. Use offset=13 to continue.]', 11);
  expect(limited.range).toEqual({ from: 11, to: 12, total: 20 });
  expect(parseReadOutput('a\nb').range).toBeUndefined();
});
