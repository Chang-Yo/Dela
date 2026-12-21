// 隔离配置目录启动真实主进程，只替换系统选文件对话框。
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const profile = mkdtempSync(join(tmpdir(), 'dela-editor-only-'));
const note = join(profile, 'notes.txt');
const markdown = join(profile, 'reading.md');
writeFileSync(note, 'original text');
writeFileSync(markdown, '# 课堂笔记');
for (const name of ['userData', 'documents', 'home']) app.setPath(name, profile);
const root = resolve(process.argv[2] || '.');
app.setAppPath(root);
process.argv.push('--no-agent');
const channels = [];
const register = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (key, fn) => {
  channels.push(key);
  register(key, fn);
};
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [note] });
dialog.showSaveDialog = async () => ({ canceled: false, filePath: join(profile, 'new.md') });
const errors = [];
app.on('browser-window-created', (_event, win) => {
  win.webContents.setBackgroundThrottling(false);
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') errors.push(event.message);
  });
});
async function smoke() {
  await app.whenReady();
  let win;
  const wait = async (test, label) => {
    for (let i = 0; i < 180; i++) {
      if (await test()) return;
      await sleep(70);
    }
    throw Error(
      label +
        ' ' +
        JSON.stringify(errors) +
        ' ' +
        (win ? await win.webContents.executeJavaScript('document.body.innerText') : ''),
    );
  };
  await wait(() => {
    win = BrowserWindow.getAllWindows()[0];
    return win?.webContents.getURL().endsWith('editor.html');
  }, '编辑器入口');
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const until = (code) => wait(() => js(code), code);
  const click = (label) =>
    js(
      `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}||b.getAttribute('aria-label')===${JSON.stringify(label)}).click()`,
    );
  await until("!!document.querySelector('main')");
  assert.equal(
    channels.some((channel) => channel.startsWith('agent:')),
    false,
  );
  assert.equal(
    Object.keys(require.cache).some((path) =>
      /(?:@earendil-works|better-sqlite3|[/\\]main-[\w-]+\.cjs$)/.test(path),
    ),
    false,
  );
  assert.equal(
    await js(
      "Promise.resolve().then(()=>window.dela.bridge.invoke('agent:list-sessions',{})).then(()=>false,()=>true)",
    ),
    true,
  );
  assert.equal(
    await js(
      "window.dela.bridge.invoke('editor:read',crypto.randomUUID()).then(()=>false,()=>true)",
    ),
    true,
  );
  await click('打开文件');
  await until("document.querySelector('.cm-content')?.innerText.includes('original text')");
  await click('切换到代码');
  await until("document.querySelector('.cm-content').isContentEditable");
  await js("document.querySelector('.cm-content').focus()");
  await until("document.activeElement.classList.contains('cm-content')");
  await js(
    "document.execCommand('selectAll'); document.execCommand('insertText', false, 'updated text')",
  );
  await until("document.querySelector('.cm-content').innerText.includes('updated text')");
  await wait(() => readFileSync(note, 'utf8') === 'updated text', '自动保存');
  await click('向右分屏');
  await until("document.querySelectorAll('[role=tabpanel]').length===2");
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [markdown] });
  await click('打开文件');
  await until("document.body.innerText.includes('课堂笔记')");
  mkdirSync('out/smoke-shots', { recursive: true });
  for (const [width, media] of [
    [560, '(width < 768px)'],
    [900, '(768px <= width < 1024px)'],
    [1240, '(width >= 1024px)'],
  ]) {
    win.setContentSize(width, 750);
    await until(`matchMedia('${media}').matches`);
    console.log('editor width', await js('window.innerWidth'));
    await win.webContents.capturePage();
    writeFileSync(
      'out/smoke-shots/editor-' + width + '.png',
      (await win.webContents.capturePage()).toPNG(),
    );
    assert.equal(await js('document.documentElement.scrollWidth<=window.innerWidth'), true);
  }
  await js(
    "document.querySelectorAll('[role=tab]').forEach(t=>{if(t.textContent.includes('notes.txt'))t.dispatchEvent(new MouseEvent('auxclick',{bubbles:true,button:1}))})",
  );
  await until("!document.body.innerText.includes('notes.txt')");
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [note] });
  await click('打开文件');
  await until("document.querySelector('.cm-content')?.innerText.includes('updated text')");
  await click('新建笔记');
  await until("document.body.innerText.includes('new.md')");
  assert(existsSync(join(profile, 'new.md')));
  const pdf = join(profile, 'reading.pdf');
  writeFileSync(pdf, await win.webContents.printToPDF({}));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [pdf] });
  await click('打开文件');
  await until("!!document.querySelector('.pdfViewer canvas')");
  await until("document.querySelector('.pdfViewer .textLayer')?.textContent.length>0");
  assert.deepEqual(errors, []);
  console.log(
    'PASS: no Agent loaded, open/edit/save/reopen, split, Markdown, create, PDF, three widths',
  );
}
require(join(root, 'out/main/index.cjs'));
smoke().then(
  () => app.exit(0),
  (error) => {
    console.error(error, errors);
    app.exit(1);
  },
);
