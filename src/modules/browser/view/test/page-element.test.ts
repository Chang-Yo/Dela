// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import script from '../../page-element.js?raw';

const inspect = window.eval(script);
const elementAt = (x: number, y: number, select: boolean) =>
  inspect({ x, y, token: select ? 'first' : undefined });

function pointAt(markup: string) {
  document.body.innerHTML = markup;
  const hit = document.querySelector('#hit')!;
  // jsdom 没有布局引擎，命中位置和可见性由样本给定。
  Object.assign(document, { elementFromPoint: () => hit });
  for (const el of document.querySelectorAll('body,body *'))
    Object.assign(el, { checkVisibility: () => !el.hasAttribute('data-invisible') });
}

it('悬停只预览范围，点击只取可见文字，过滤表单、导航与隐藏节点', () => {
  pointAt(`<section id="hit"><nav>导航</nav><h2>提交要求</h2><p>请交报告。</p>
    <input value="姓名"><textarea>私人备注</textarea><div contenteditable="true">草稿</div>
    <aside aria-hidden="true">折叠内容</aside><span inert>后台内容</span><span data-invisible>隐藏文字</span>
    <script>不可见脚本</script></section><p>无关段落</p>`);
  expect(elementAt(0.5, 0.5, false)?.text).toBe('');
  expect(elementAt(0.5, 0.5, true)?.text).toBe('h2: 提交要求\np: 请交报告。');
});

it('表格行补上各列的表头，不把其他行附带进来', () => {
  pointAt(`<table>
    <tr><th>项目<span hidden>隐藏数据</span></th><th>得分</th></tr>
    <tr><td>实验记录</td><td>40</td></tr>
    <tr><td><p id="hit">数据分析</p></td><td>60</td></tr>
  </table>`);
  expect(elementAt(0.1, 0.2, true)?.text).toBe('td: 项目：数据分析\ntd: 得分：60');
});

it('不能通过点击编辑区、嵌入页面或密码框引用内容', () => {
  for (const html of [
    '<div contenteditable><p id="hit">密码</p></div>',
    '<iframe id="hit"></iframe>',
    '<input id="hit" type="password">',
  ]) {
    pointAt(html);
    expect(elementAt(0, 0, true)).toBeNull();
  }
});

it('按文档顺序保留标题、链接和控件语义，移除链接里的凭据与参数', () => {
  pointAt(`<article id="hit"><h1>操作系统</h1>
    <div role="heading" aria-level="2">实验<span>说明</span></div>
    <a href="https://me:pass@example.org/lab?id=1&amp;token=secret#private"><span>查看讲义</span></a>
    <button aria-expanded="false" aria-label="目录"><svg></svg></button>
    <button disabled>提交</button><a href="javascript:void(0)">返回</a></article>`);
  expect(elementAt(0.2, 0.3, true)?.text.split('\n')).toEqual([
    'h1: 操作系统',
    'h2: 实验说明',
    'a href="https://example.org/lab": 查看讲义',
    'button [expanded=false]: 目录',
    'button [disabled]: 提交',
    'a: 返回',
  ]);
});

it('选中段落保留内部相对链接，不扩到相邻段落', () => {
  pointAt('<p id="hit">详见<a href="/guide">指南</a>。</p><p>无关内容</p>');
  const text = elementAt(0.1, 0.1, true)?.text;
  expect(text).toBe('p: 详见指南 [a href="' + location.origin + '/guide"]。');
});

it('页内链接保留实际目标，跳过没有对应元素的私有片段', () => {
  pointAt(`<section id="hit"><a href="#controls">基础控件</a><a href="#token=secret">授权</a></section>
    <h2 id="controls">控件列表</h2>`);
  const here = location.origin + location.pathname;
  expect(elementAt(0.5, 0.5, true)?.text).toBe(
    'a href="' + here + '#controls": 基础控件\na href="' + here + '": 授权',
  );
});

it('复读跟随选中的原节点，状态改变时读取新文字，切换作业后拒绝旧选区', () => {
  pointAt('<article><h2>进程调度</h2><p id="hit">尚未提交</p></article><p>别的内容</p>');
  expect(elementAt(0.2, 0.3, true)?.text).toContain('尚未提交');
  const hit = document.querySelector('#hit')!;
  hit.textContent = '已提交';
  Object.assign(document, { elementFromPoint: () => document.body.lastChild });
  const read = () => inspect({ read: true, element: 'first' });
  expect(read()?.text).toBe('p: 已提交');
  document.querySelector('h2')!.textContent = '内存管理';
  expect(read()).toBeNull();
  expect(inspect({ read: true }).text).toContain('内存管理');
});

it('整页按偏移量读取已渲染的长正文，不带输入草稿与隐藏文字', () => {
  const long = '数据'.repeat(7512);
  pointAt(`<h2>课程</h2><p id="hit">${long}</p><textarea>私人草稿</textarea>
    <span hidden>令牌</span><button aria-pressed="true">完成</button>`);
  const first = inspect({ read: true });
  const last = inspect({ read: true, offset: first.nextOffset });
  expect(first.nextOffset).toBeGreaterThan(0);
  expect(first.text + last.text).toBe(`h2: 课程\np: ${long}\nbutton [pressed=true]: 完成`);
  expect(last.nextOffset).toBeUndefined();
});

it('当前屏幕按文字位置截取跨屏长段落，也尊重面板自身的滚动位置', () => {
  pointAt('<p id="hit" style="overflow-y:auto;overflow-x:visible">起始可见末尾</p>');
  const hit = document.getElementById('hit')!;
  hit.getBoundingClientRect = () => new DOMRect(0, 0, 80, 20);
  const range = document.createRange();
  // 每行两个字，面板滚到第二行，首尾两行都在面板外。
  range.getBoundingClientRect = () => {
    const top = (Math.floor(range.startOffset / 2) - 1) * 20;
    const bottom = (Math.ceil(range.endOffset / 2) - 1) * 20;
    return new DOMRect(0, top, 80, bottom - top);
  };
  const create = vi.spyOn(document, 'createRange').mockReturnValue(range);
  try {
    expect(inspect({ read: true, viewport: true }).text).toBe('p: 可见');
    expect(inspect({ read: true }).text).toBe('p: 起始可见末尾');
  } finally {
    create.mockRestore();
  }
});
