import { expect, it } from 'vitest';
import { addressToUrl } from '../address';

it.each([
  ['https://sjtu.edu.cn/a?b=1', 'https://sjtu.edu.cn/a?b=1'],
  [' canvas.sjtu.edu.cn/courses ', 'https://canvas.sjtu.edu.cn/courses'],
  ['交大.中国', new URL('https://交大.中国').href],
  ['localhost:5173/app', 'http://localhost:5173/app'],
  ['127.0.0.1:8080', 'http://127.0.0.1:8080/'],
  ['[::1]:3000', 'http://[::1]:3000/'],
])('%s 当作网址打开', (input, url) => {
  expect(addressToUrl(input, 'bing')).toBe(url);
});

it.each([
  '机器学习',
  'what is node.js',
  'C++ & Rust',
  '3.14',
  'javascript:alert(1)',
  'file:///etc',
])('%s 交给搜索引擎', (input) => {
  const url = new URL(addressToUrl(input, 'baidu'));
  expect(url.origin).toBe('https://www.baidu.com');
  expect(url.searchParams.get('wd')).toBe(input);
});
