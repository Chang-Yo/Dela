// 运行指定目录里的十个同一发布者签名包。桌面配置和回环模型均为本次测试专用。
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { app, dialog, type BrowserWindow, type MessageBoxOptions } from 'electron';
import { z } from 'zod';
import { inspectPackage } from '@dela-agent/app-host';
import { MockOpenAiServer, mockFrames } from '@dela-agent/harness/testing/server';
import type { WorkspaceChat } from '@dela-agent/platform/protocol/agent';
import type { SkillView } from '@dela-agent/platform/protocol/capabilities';
import type { DocumentContent, WorkspaceEntry } from '@dela-agent/platform/protocol/workbench';
import type { AppInfo } from '../src/modules/apps/contract';

const directory = process.argv[2];
if (!directory || process.argv.length !== 3)
  throw new Error('请指定十个已签名的 Dela 应用包所在目录。');
const packages = readdirSync(directory, { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.delaapp'))
  .map((entry) => resolve(directory, entry.name));
const temp = process.env.DELA_SMOKE_TEMP;
assert(temp, '请通过 pnpm smoke:apps-suite 运行此检查');
const profile = realpathSync(mkdtempSync(join(temp, 'dela-suite-')));
for (const name of ['userData', 'sessionData', 'home', 'documents'] as const)
  app.setPath(name, profile);
process.env.DELA_USER_DATA = profile;
process.env.PI_CODING_AGENT_DIR = join(profile, 'pi');
app.getAppPath = () => resolve('.');
// 取走目录参数，避免桌面将其视为待打开的文件。
process.argv.splice(2, 1, '--terminal-smoke-test');

const pages = new Map([
  ['sjtu.campus', /jAccount/],
  ['sjtu.canvas', /连接 Canvas/],
  ['sjtu.classroom', /登录交大视频/],
  ['sjtu.jcourse', /选课社区/],
  ['sjtu.jwc', /教务通知/],
  ['sjtu.mail', /连接邮箱/],
  ['sjtu.pan', /启动时自动拉取云盘项目/],
  ['sjtu.shuiyuan', /连接水源社区/],
  ['sjtu.timetable', /连接教学信息服务网/],
]);
const ids = [...pages.keys(), 'sjtu.academics'].sort();
const pinned = ['sjtu.canvas', 'sjtu.classroom', 'sjtu.mail', 'sjtu.shuiyuan', 'sjtu.timetable'];
const tools = [
  'academics_grades',
  'list_canvas_courses',
  'list_classroom_courses',
  'jcourse_hot_courses',
  'list_jwc_notices',
  'list_mail_folders',
  'shuiyuan_status',
  'query_schedule',
];

async function verify(win: BrowserWindow) {
  const js = (code: string) => win.webContents.executeJavaScript(code, true);
  const call = <T>(method: string, input?: unknown): Promise<T> =>
    js(`window.dela.bridge.invoke(${JSON.stringify(method)},${JSON.stringify(input)})`);
  async function until(test: () => Promise<boolean> | boolean, label: string) {
    const end = Date.now() + 14000;
    while (Date.now() < end) {
      if (await test()) return;
      await wait(80);
    }
    throw new Error('等待超时 ' + label + ' ' + (await js('document.body.innerText.slice(0,300)')));
  }
  const list = () => call<AppInfo[]>('apps:list');
  const skills = async () =>
    (await call<SkillView[]>('capabilities:listSkills'))
      .filter((item) => item.origin === 'app' && item.enabled)
      .map((item) => item.group?.id)
      .sort();
  const nav = `[...document.querySelectorAll('[aria-label="功能入口"] button')]`;
  const labels = (): Promise<string[]> => js(`${nav}.map(b=>b.textContent.trim())`);
  const click = (name: string) =>
    js(`${nav}.find(b=>b.textContent.trim()===${JSON.stringify(name)}).click()`);
  async function showPage(info: AppInfo) {
    if (info.preset) await click(info.name);
    else {
      await click('应用');
      const button = `[...document.querySelectorAll('li')].find(row=>row.querySelector('h2')?.textContent===${JSON.stringify(info.name)})?.querySelector('button')`;
      await until(() => js(`${button}?.textContent==='打开'`), info.id + ' 安装页入口');
      await js(`${button}.click()`);
    }
    const frame = `[...document.querySelectorAll('iframe')].find(el=>el.title===${JSON.stringify(info.name)})`;
    await until(() => js(`${frame}?.getAttribute('sandbox')==='allow-scripts'`), info.id + ' 沙箱');
    const url = await js(`${frame}.src`);
    await until(async () => {
      const child = win.webContents.mainFrame.frames.find((item) => item.url === url);
      if (!child) return false;
      const text = await child.executeJavaScript('document.body?.innerText || ""');
      if (typeof text !== 'string' || !pages.get(info.id)!.test(text)) return false;
      assert.equal(
        await child.executeJavaScript(
          "typeof window.dela === 'undefined' && typeof window.require === 'undefined'",
        ),
        true,
      );
      return true;
    }, info.id + ' 页面');
  }
  async function edit(stage: string) {
    const original = 'Dela ' + stage;
    const changed = original + ' updated';
    const file = await call<WorkspaceEntry>('workspace:create', {
      parentId: null,
      name: stage + '.txt',
      kind: 'file',
      text: original,
    });
    const { path } = file;
    assert.ok(path && path.startsWith(profile));
    const read = () => call<DocumentContent>('workspace:read', file.id);
    assert.equal((await read()).text, original);
    win.webContents.send('workspace:openFiles', [path]);
    const editor = `[...document.querySelectorAll('.cm-content')].find(el=>el.innerText.includes(${JSON.stringify(original)}))`;
    await until(() => js(`Boolean(${editor})`), stage + ' 打开编辑器');
    if (!(await js(`${editor}.isContentEditable`)))
      await js(`document.querySelector('[aria-label="切换到代码"]').click()`);
    await until(() => js(`${editor}?.isContentEditable`), stage + ' 切换编辑');
    await js(`${editor}.focus()`);
    await until(() => js(`document.activeElement===${editor}`), stage + ' 聚焦编辑');
    await js(
      `document.execCommand('selectAll'); document.execCommand('insertText',false,${JSON.stringify(changed)})`,
    );
    await until(() => readFileSync(path, 'utf8') === changed, stage + ' 自动保存');
    assert.equal((await read()).text, changed);
    return path;
  }
  const model = await MockOpenAiServer.start();
  let cleanCatalog: string[] = [];
  let cleanTools: string[] = [];
  async function ask(stage: 'empty' | 'installed' | 'removed') {
    const discover =
      stage === 'installed' || (stage === 'removed' && cleanTools.includes('tool_search'));
    const session = await call<WorkspaceChat>('agent:create-session', { projectId: null });
    assert(session.sessionId);
    assert.equal(session.projectId, null);
    const before = model.requests.length;
    const expected = 'ok-' + stage;
    if (discover)
      model.enqueue({
        kind: 'sse',
        frames: [
          mockFrames.toolCallDelta({
            index: 0,
            id: 'search',
            name: 'tool_search',
            arguments: JSON.stringify({
              regex: `^mcp__app_.*__(?:${tools.join('|')})$`,
              top_k: 10,
            }),
          }),
          mockFrames.finishFrame('tool_calls'),
        ],
      });
    model.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta(expected), mockFrames.finishFrame('stop')],
    });
    const chat = await call<WorkspaceChat>('agent:ask', {
      sessionId: session.sessionId,
      text: '回复测试状态 ' + stage,
      attachments: [],
      comments: [],
      context: [],
    });
    assert.equal(chat.messages.at(-1)?.content, expected);
    const sent = model.requests.slice(before);
    assert.equal(sent.length, discover ? 2 : 1);
    const prompt = JSON.stringify(sent[0]!.body);
    const names = z
      .object({ tools: z.array(z.object({ function: z.object({ name: z.string() }) })) })
      .parse(sent[0]!.body)
      .tools.map((tool) => tool.function.name)
      .sort();
    const catalog = prompt.match(/<available_skills>.*?<\/available_skills>/g) ?? [];
    if (stage === 'empty') {
      cleanTools = names;
      cleanCatalog = catalog;
    }
    assert.deepEqual(catalog, cleanCatalog, '安装或移除应用更改了通用会话的默认技能列表');
    assert(!/mcp__app_|sjtu\./.test(prompt), '通用会话预先加载了应用上下文');
    if (stage === 'removed')
      assert.deepEqual(names, cleanTools, '卸载后通用会话的工具列表没有复原');
    if (discover) {
      const result = JSON.stringify(sent[1]!.body);
      for (const name of tools)
        assert.equal(
          new RegExp('mcp__app_\\w+__' + name + '\\b').test(result),
          stage === 'installed',
          stage + ' 按需发现 ' + name,
        );
    }
    const reopened = await call<WorkspaceChat>('agent:open-session', {
      sessionId: session.sessionId,
    });
    assert.equal(reopened.messages.at(-1)?.content, expected);
    return session.sessionId;
  }
  try {
    await until(() => js("!!document.querySelector('[aria-label=功能入口]')"), '桌面导航');
    assert.equal(packages.length, ids.length);
    const manifests = await Promise.all(
      packages.map(async (file) => {
        const { publisher, manifest } = await inspectPackage(file);
        return { id: manifest.id, publisher };
      }),
    );
    assert.deepEqual(manifests.map((item) => item.id).sort(), ids);
    assert.equal(new Set(manifests.map((item) => item.publisher)).size, 1);
    const confirmations: string[] = [];
    Object.assign(dialog, {
      showOpenDialog: async () => ({ canceled: false, filePaths: packages }),
      showMessageBox: async (options: MessageBoxOptions) => {
        if (options.title !== 'Dela 应用' || !/^(安装|卸载)「.+」？$/.test(options.message))
          throw new Error('意外的确认请求');
        confirmations.push(options.message);
        return { response: 1, checkboxChecked: false };
      },
    });
    const config = join(profile, '.dela');
    mkdirSync(config, { recursive: true });
    writeFileSync(
      join(config, 'config.json'),
      JSON.stringify({
        providers: {
          fixture: {
            name: 'Suite',
            baseUrl: model.baseUrl,
            apiKey: 'local-fixture',
            models: { 'suite-model': {} },
          },
        },
      }),
      { flag: 'wx' },
    );
    const baseline = await labels();
    assert(baseline.includes('应用'));
    assert.deepEqual(await list(), []);
    assert.deepEqual(await skills(), []);
    const first = await edit('empty');
    const previous = await ask('empty');
    console.log('PASS empty desktop, editor autosave and local Agent');
    const installed = await call<AppInfo[]>('apps:install');
    assert.deepEqual(installed.map((item) => item.id).sort(), ids);
    assert.equal(confirmations.length, 10);
    assert(
      installed.every(
        (item) => item.publisher === manifests[0]!.publisher && item.enabled && item.agent,
      ),
    );
    assert.deepEqual(
      installed
        .filter((item) => item.preset)
        .map((item) => item.id)
        .sort(),
      pinned,
    );
    assert.equal(installed.filter((item) => item.views.length).length, pages.size);
    const contributors = ids.filter((id) => !['sjtu.campus', 'sjtu.pan'].includes(id));
    assert.deepEqual(
      installed
        .filter((item) => item.servers === 1)
        .map((item) => item.id)
        .sort(),
      contributors,
    );
    assert.deepEqual(await skills(), contributors);
    const expected = installed.filter((item) => item.preset).map((item) => item.name);
    await until(async () => {
      const current = await labels();
      return expected.every((name) => current.includes(name));
    }, '默认主导航');
    for (const item of installed) {
      assert.equal((await labels()).includes(item.name), !!item.preset);
      if (item.views.length) await showPage(item);
    }
    await edit('installed');
    await ask('installed');
    console.log(
      'PASS ten signed packages, five navigation entries, nine sandboxed pages, eight skills and MCP servers',
    );
    for (const item of installed.toReversed())
      await call('apps:update', { id: item.id, action: 'uninstall' });
    assert.equal(confirmations.length, 20);
    assert.deepEqual(await list(), []);
    assert.deepEqual(await skills(), []);
    await until(
      async () => JSON.stringify(await labels()) === JSON.stringify(baseline),
      '还原主导航',
    );
    await edit('removed');
    await ask('removed');
    assert.equal(readFileSync(first, 'utf8'), 'Dela empty updated');
    assert.equal(
      (await call<WorkspaceChat>('agent:open-session', { sessionId: previous })).messages.at(-1)
        ?.content,
      'ok-empty',
    );
    console.log(
      'PASS all ten removed, original navigation, edited file and conversations retained',
    );
  } finally {
    await model.close();
  }
}

app.once('browser-window-created', (_event, win) => {
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once(
    'did-finish-load',
    () =>
      void verify(win)
        .then(() => app.quit())
        .catch((error: unknown) => {
          console.error(error);
          app.exit(1);
        }),
  );
});
const entry = resolve('out/main/index.cjs');
assert(existsSync(entry), '请先构建 Dela 桌面端');
createRequire(resolve('package.json'))(entry);
