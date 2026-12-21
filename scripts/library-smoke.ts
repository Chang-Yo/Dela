// 运行实际桌面包，模型只在本机用固定的读写步骤应答。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { app, type BrowserWindow } from 'electron';
import { workspaceChatSchema } from '@dela/platform/protocol/agent';
import type { WorkspaceEntry } from '@dela/platform/protocol/workbench';
import { notes, prompts, startHarnessModel } from '../packages/harness/src/node/harness-model';

const profile = mkdtempSync(join(tmpdir(), 'dela-library-'));
const bare =
  process.argv.includes('--no-extensions') || process.argv.includes('--expect-no-extensions');
const expected = ['automation', 'document-agent', 'library', 'notifications', 'todo'].filter(
  (id) =>
    !bare &&
    !process.argv.includes(`--no-${id}`) &&
    !(id === 'library' && process.argv.includes('--expect-absent')),
);
const enabled = expected.includes('library');
const oldTodo = join(profile, '.dela', 'skills', 'todo', 'SKILL.md');
const simulateUpgrade =
  process.argv.includes('--no-extensions') &&
  existsSync('extensions/todo/main/agent/skill/SKILL.md');
app.getAppPath = () => resolve('.');
for (const name of ['userData', 'documents', 'home'] as const) app.setPath(name, profile);
process.env.DELA_USER_DATA = profile;
process.env.PI_CODING_AGENT_DIR = join(profile, 'pi');
process.argv.push('--terminal-smoke-test');

async function verify(
  window: BrowserWindow,
  server: Awaited<ReturnType<typeof startHarnessModel>>,
) {
  const js = (source: string) => window.webContents.executeJavaScript(source, true);
  const invoke = (channel: string, input?: unknown) =>
    js(`window.dela.bridge.invoke(${JSON.stringify(channel)},${JSON.stringify(input)})`);
  const until = async (test: string) => {
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      if (await js(test)) return;
      await wait(75);
    }
    throw new Error(
      '等待桌面超时 ' + test + '\n' + (await js('document.body.innerText.slice(0,600)')),
    );
  };
  await until("!!document.querySelector('main')");
  assert.deepEqual(await js('[...window.dela.extensions].sort()'), expected);
  const events: string[] = await js('window.dela.bridge.queryEvents');
  for (const id of ['automation', 'notifications', 'todo']) {
    assert.equal(events.includes(`${id}:state`), expected.includes(id), id);
    if (!expected.includes(id)) await assert.rejects(invoke(`${id}:state`), /未启用/);
  }
  const cancel = invoke('document-agent:cancelExplanation', '7fa18a61-6ec4-4373-9318-14b0b9f63472');
  if (expected.includes('document-agent')) await cancel;
  else await assert.rejects(cancel, /未启用/);
  async function todoOrigin() {
    const skills: { name: string; origin: string }[] = await invoke('capabilities:listSkills');
    return skills.find((skill) => skill.name === 'todo')?.origin;
  }
  assert.equal(await todoOrigin(), expected.includes('todo') ? 'builtin' : undefined);
  console.log('Active extensions:', expected.join(', ') || 'none');
  const entry = `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='资料')`;
  await until("!!document.querySelector('[aria-label=常用入口]')");
  const feature = (label: string) =>
    `[...document.querySelectorAll('[aria-label=功能入口] button')].find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
  const todo = feature('待办');
  const bell = `document.querySelector('button[title="通知"]')`;
  assert.equal(await js(`Boolean(${feature('自动化')})`), expected.includes('automation'));
  assert.equal(await js(`Boolean(${todo})`), expected.includes('todo'));
  assert.equal(await js(`Boolean(${bell})`), expected.includes('notifications'));
  if (expected.includes('todo')) {
    await js(`${todo}.click()`);
    await until(`[...document.querySelectorAll('h1')].some(h=>h.textContent==='待办')`);
    const custom = `document.querySelector('button[title="自定义导航"]')`;
    const toggle = `document.querySelector('[aria-label="在导航中显示待办"]')`;
    await js(`${custom}.click()`);
    await until(`!!${toggle}`);
    await js(`${toggle}.click()`);
    await until(`!${todo}`);
    await js(`${toggle}.click()`);
    await until(`!!${todo}`);
    await js(`${custom}.click()`);
  }
  if (expected.includes('notifications')) {
    await js(`${bell}.click()`);
    await until(`[...document.querySelectorAll('h1')].some(h=>h.textContent==='通知')`);
  }
  assert.equal(await js(`Boolean(${entry})`), enabled);
  if (enabled) {
    await js(`${entry}.click()`);
    await until(
      `[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='我的文件').length===1`,
    );
    assert.equal(
      await js(`document.querySelectorAll('[aria-label="刷新课程资料"]').length`),
      process.argv.includes('--no-campus') ? 0 : 1,
    );
  }
  const general = workspaceChatSchema.parse(
    await invoke('agent:create-session', { projectId: null }),
  );
  await invoke('agent:ask', {
    sessionId: general.sessionId,
    text: prompts.resume,
    attachments: [],
    context: [],
    comments: [],
  });
  const prompt = JSON.stringify(server.requests.at(-1)?.body);
  assert.ok(prompt);
  assert.ok(general.cwd && !general.cwd.endsWith('workspace'));
  assert.doesNotMatch(
    prompt,
    /External directories:|Workspace files:|Canvas course materials:|canvas|shuiyuan|jcourse|timetable|sjtu[.]/i,
  );

  if (!expected.includes('todo'))
    assert.doesNotMatch(prompt, /Manage personal tasks and read schedules/i);
  if (simulateUpgrade) {
    assert.equal(
      readFileSync(oldTodo, 'utf8'),
      readFileSync('extensions/todo/main/agent/skill/SKILL.md', 'utf8'),
    );
    writeFileSync(
      oldTodo,
      '---\nname: todo\ndescription: My personal workflow\n---\nA user skill.\n',
    );
    assert.equal(await todoOrigin(), 'user');
  }
  const project = (await invoke('workspace:create', {
    kind: 'project',
    name: '独立项目',
    parentId: null,
  })) as WorkspaceEntry;
  assert.ok(project.path);
  const projectId = project.id;
  const file = (await invoke('workspace:create', {
    kind: 'file',
    name: 'notes.md',
    parentId: projectId,
  })) as WorkspaceEntry;
  assert.equal(file.id, join(project.path, 'notes.md'));
  const doc = await invoke('workspace:read', file.id);
  await invoke('workspace:saveNote', {
    id: file.id,
    revision: doc.revision,
    text: '从资料导出的副本',
  });
  const documentTab = 'document:' + file.id;
  const tabs = enabled ? [documentTab] : ['document:source:canvas-file:42', documentTab];
  await invoke('workspace:saveLayout', {
    projectId,
    layout: { focus: 'primary', root: { type: 'group', id: 'primary', tabs, active: tabs[0] } },
  });
  const menu = `document.querySelector('[aria-label="独立项目 的项目菜单"]')`;
  await until(`!!${menu}`);
  await js(
    `${menu}.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}))`,
  );
  const open = `[...document.querySelectorAll('[role=menuitem]')].find(item=>item.textContent.trim()==='打开项目')`;
  await until(`!!${open}`);
  await js(`${open}.click()`);
  await until(`document.body.innerText.includes('从资料导出的副本')`);
  await js(`document.querySelector('[aria-label="切换到代码"]')?.click()`);
  await until("!!document.querySelector('.cm-content[contenteditable=true]')");
  await js(
    `document.querySelector('.cm-content').focus(); document.execCommand('selectAll');document.execCommand('insertText', false, '${notes[0]}')`,
  );
  await until(
    `window.dela.bridge.invoke('workspace:read',${JSON.stringify(file.id)}).then(doc=>doc.text==='${notes[0]}')`,
  );
  assert.equal(readFileSync(file.id, 'utf8'), notes[0]);
  const chat = workspaceChatSchema.parse(await invoke('agent:create-session', { projectId }));
  assert.equal(chat.cwd, project.path);
  const answer = workspaceChatSchema.parse(
    await invoke('agent:ask', {
      sessionId: chat.sessionId,
      text: prompts.edit,
      attachments: [],
      context: [],
      comments: [],
    }),
  );
  assert.ok(answer.messages.at(-1)?.content.includes(notes[1]), 'Agent 项目读写失败');
  assert.ok(
    answer.messages.some((message) =>
      message.toolResults?.some((tool) => tool.name === 'read' && !tool.output?.isError),
    ),
  );
  assert.ok(!JSON.stringify(server.requests.at(-1)?.body).includes('Canvas course materials: '));
  assert.equal(readFileSync(file.id, 'utf8'), notes[1]);
  console.log(
    'Library ' +
      (enabled ? 'enabled' : 'absent') +
      ': restored a local document, saved from Editor and read/edited through the Agent.',
  );
}

async function run() {
  const server = await startHarnessModel();
  if (simulateUpgrade) {
    mkdirSync(join(profile, '.dela', 'skills', 'todo'), { recursive: true });
    writeFileSync(oldTodo, readFileSync('extensions/todo/main/agent/skill/SKILL.md'));
  }
  mkdirSync(join(profile, '.dela'), { recursive: true });
  writeFileSync(
    join(profile, '.dela', 'config.json'),
    JSON.stringify({
      providers: {
        demo: {
          name: 'Demo',
          baseUrl: server.baseUrl,
          apiKey: 'local-only',
          models: { 'mock-model': {} },
        },
      },
    }),
  );
  app.once('browser-window-created', (_event, window) => {
    window.webContents.setBackgroundThrottling(false);
    window.webContents.once('did-finish-load', () => {
      void verify(window, server)
        .finally(() => server.close())
        .then(() => app.quit())
        .catch(fail);
    });
  });
  createRequire(join(process.cwd(), 'package.json'))(resolve('out/main/index.cjs'));
}
function fail(error: unknown) {
  console.error(error);
  app.exit(1);
}
void run().catch(fail);
