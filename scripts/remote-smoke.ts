// 远程项目的真实窗口冒烟：真 preload、真 renderer、真主进程 IPC，远端也真连（需要
// DELA_REMOTE_HOST / DELA_REMOTE_KEY，未设置则跳过并退出 0）；这种链路在 jsdom 里只能靠假 window.dela 代替。
import { app, BrowserWindow, ipcMain } from 'electron';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { provideHostPorts } from '@dela-agent/platform/ports';
import { electronPorts } from '../src/app/main/host-electron';
import { openDatabase } from '@dela-agent/harness/database';
import { registerModuleIpc } from '../src/app/main/ipc';
import { modules } from '../src/app/modules';
import { registerAgentIpc } from '../src/app/main/agent-ipc';
import { remoteBackend } from '@dela-agent/platform/remote/operations';
import { exec, probeRemote, shellQuote } from '@dela-agent/platform/remote/transport';
import { registerPreviewProtocol, registerPreviewScheme } from '../src/modules/workspace';

const host = process.env.DELA_REMOTE_HOST;
if (!host) {
  console.log(JSON.stringify({ result: 'skipped', reason: '未设置 DELA_REMOTE_HOST' }));
  app.exit(0);
}
const target = { host: host!, keyPath: process.env.DELA_REMOTE_KEY ?? null };
const profile = mkdtempSync(join(tmpdir(), 'dela-remote-gui-'));
app.setPath('userData', profile);
app.setPath('documents', profile);
app.setPath('home', profile);
// 入口在 .tools/ 时 getAppPath() 不是仓库根，找不到 vendor/ 下的 helper 而静默降级成 ssh；
// 对齐成仓库根，让冒烟真的走 helper 通道。
app.getAppPath = () => process.cwd();
registerPreviewScheme();

const errors: string[] = [];
let fixtureRoot: string | null = null;

app
  .whenReady()
  .then(async () => {
    provideHostPorts(electronPorts);
    openDatabase(modules);

    // 远端夹具：放在主目录下，这样向导从主目录点一层就能到。
    const home = (await probeRemote(target)).home;
    const root = `${home}/dela-gui-smoke`;
    // 只清理本次独占创建的目录。若服务器上已有同名目录，直接停止。
    const quoted = shellQuote(root);
    await exec(target, `mkdir -m 700 -- ${quoted}`);
    fixtureRoot = root;
    await exec(
      target,
      `mkdir ${quoted}/sub && printf 'hello\\n' > ${quoted}/'a b.txt' && printf 'nested\\n' > ${quoted}/sub/nested.md`,
    );

    registerModuleIpc(modules, registerAgentIpc());
    for (const module of modules) module.register?.();
    registerPreviewProtocol();
    ipcMain.handle('window:get-state', () => ({ maximized: false }));
    const win = new BrowserWindow({
      width: 1440,
      height: 960,
      show: false,
      webPreferences: {
        preload: join(process.cwd(), 'out/preload/index.cjs'),
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
        nodeIntegration: false,
      },
    });
    win.webContents.on('console-message', (event) => {
      if (event.level === 'warning' || event.level === 'error') errors.push(event.message);
    });
    const evaluate = (code: string) => win.webContents.executeJavaScript(code, true);
    const wait = async (code: string, label = code) => {
      // 向导「连接」要上传并启动 helper，慢链路上 15 秒不够。
      for (let i = 0; i < 300; i++) {
        if (await evaluate(code)) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const roles = await evaluate(
        `[...document.querySelectorAll('[role]')].slice(0, 40).map(e => e.getAttribute('role') + ':' + (e.getAttribute('aria-label') ?? '')).join(' | ')`,
      );
      throw new Error(
        `等待超时：${label}\n角色：${roles}\n${errors.join('\n')}\n${await evaluate('document.body.innerText')}`,
      );
    };
    // 同名按钮可能同时存在于多处，取可见的最后一个。
    const click = (text: string) =>
      evaluate(
        `(() => {
          const buttons = [...document.querySelectorAll('button')].filter(b => b.textContent.trim() === ${JSON.stringify(text)} && b.offsetParent !== null);
          if (!buttons.length) throw new Error('按钮不存在：' + ${JSON.stringify(text)});
          buttons.at(-1).click();
        })()`,
      );
    // 截图落到 out/smoke-shots/：面板的样子要人眼看，断言只管行为。
    const shotDir = join(process.cwd(), 'out', 'smoke-shots');
    mkdirSync(shotDir, { recursive: true });
    const shoot = async (name: string) => {
      // 隐藏窗口第一次捕获会返回上次绘制的帧，同时唤醒下一帧。
      await win.webContents.capturePage();
      await new Promise((resolve) => setTimeout(resolve, 150));
      writeFileSync(
        join(shotDir, `remote-${name}.png`),
        (await win.webContents.capturePage()).toPNG(),
      );
    };
    const clickLabel = (label: string) =>
      evaluate(`document.querySelector('[aria-label=${JSON.stringify(label)}]').click()`);
    const type = (label: string, value: string) =>
      evaluate(`(() => {
        const input = document.querySelector('[aria-label=${JSON.stringify(label)}]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);

    await win.loadFile(join(process.cwd(), 'out/renderer/index.html'), {
      query: { 'smoke-test': '1' },
    });
    await evaluate(
      `(() => { const style = document.createElement('style'); style.textContent = '* { transition: none !important; animation: none !important; }'; document.head.append(style); })()`,
    );

    await wait(`document.querySelector('[aria-label="新建项目"]') !== null`, '侧栏新建项目按钮');
    await clickLabel('新建项目');
    await wait(`document.body.innerText.includes('新建远程项目')`, '新建项目弹窗');
    await click('新建远程项目');
    await wait(`document.querySelector('[aria-label="服务器"]') !== null`, '新建远程项目面板');
    await shoot('panel-initial');
    await evaluate(
      `document.querySelector('[aria-label="服务器"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`,
    );
    await wait(`document.querySelectorAll('[role="option"]').length > 0`, '服务器下拉框');
    await shoot('server-dropdown');
    await evaluate(
      `[...document.querySelectorAll('[role="option"]')].at(-1).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`,
    );
    await wait(`document.querySelector('[aria-label="SSH 目的地"]') !== null`, '连接表单');
    await type('SSH 目的地', host!);
    if (target.keyPath) await type('私钥文件', target.keyPath);
    await shoot('connection-form');
    const helperCount = async () =>
      Number(
        (await exec(target, 'pgrep -f "[d]ela-helper --port" | wc -l')).stdout.toString().trim(),
      );
    await click('保存并连接');
    await wait(
      `[...document.querySelectorAll('[role="option"] button')].some(b => b.textContent.trim() === 'dela-gui-smoke')`,
      '面板里的远端目录清单',
    );
    assert.ok((await helperCount()) >= 1, '连接后服务器上应有 helper 进程');
    const helpersAfterConnect = await helperCount();
    await shoot('directory-home');

    await evaluate(
      `[...document.querySelectorAll('[role="option"] button')].find(b => b.textContent.trim() === 'dela-gui-smoke').click()`,
    );
    await wait(
      `document.querySelector('[aria-label="项目名称"]').value === 'dela-gui-smoke'`,
      '项目名称跟随选中的目录',
    );
    await shoot('directory-selected');

    await click('添加项目');
    await wait(
      `document.querySelector('[role="treeitem"][aria-label="a b.txt"]') !== null`,
      '远端目录树里的文件行',
    );
    const entry = await evaluate(`(async () => {
      const state = await window.dela.bridge.invoke('workspace:state');
      const item = state.entries.find(e => e.name === 'dela-gui-smoke');
      return item ? { id: item.id, remoteId: item.remoteId ?? null, path: item.path ?? null } : null;
    })()`);
    assert.ok(entry, '工作区状态里没有刚添加的远程项目');
    assert.ok(entry.remoteId, `远程项目的 remoteId 没有传到渲染端：${JSON.stringify(entry)}`);
    assert.equal(entry.path, root);

    const title = await evaluate(
      `document.querySelector('[role="treeitem"][aria-label="a b.txt"]').querySelector('[title]').getAttribute('title')`,
    );
    assert.equal(title, `${host}:${root}/a b.txt`);
    await evaluate(`document.querySelector('[role="treeitem"][aria-label="sub"]').click()`);
    await wait(
      `document.querySelector('[role="treeitem"][aria-label="nested.md"]') !== null`,
      '第二层远端清单（点目录才拉）',
    );
    const tabsBefore = await evaluate(`document.querySelectorAll('[role="tab"]').length`);
    assert.ok(
      (await helperCount()) >= helpersAfterConnect,
      '向导建立的那条 helper 通道没有留在原地：目录树列一层时它不见了',
    );
    await evaluate(`document.querySelector('[role="treeitem"][aria-label="a b.txt"]').click()`);
    await wait(
      `document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.includes('a b.txt')`,
      '远端文件预览标签',
    );
    await wait(
      `document.querySelector('section[aria-label="文件：a b.txt"] [role="textbox"][aria-label="文件只读预览"]')?.textContent.includes('hello')`,
      '预览里的远端文件内容',
    );
    assert.equal(
      await evaluate(`document.querySelectorAll('[role="tab"]').length`),
      tabsBefore + 1,
      '点远端文件应该新增一个预览标签',
    );

    // 远端已支持重命名和新建文件夹，删除必须显示远端语义，不能误用本机回收站。
    // Radix 的菜单在 pointerdown 上开，不是 click。
    const menuItems = `[...document.querySelectorAll('[role="menuitem"]')].map(i => i.textContent.trim()).join('|')`;
    const openMenu = (label: string) =>
      evaluate(`(() => {
        const el = document.querySelector('[aria-label=${JSON.stringify(`${label} 的操作`)}]');
        const init = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' };
        el.dispatchEvent(new PointerEvent('pointerdown', init));
        el.dispatchEvent(new PointerEvent('pointerup', init));
      })()`);
    const closeMenu = `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`;
    await openMenu('a b.txt');
    await wait(`${menuItems}.includes('下载到本地')`, '远端文件的下载入口');
    const fileMenu = await evaluate(menuItems);
    assert.ok(fileMenu.includes('用系统默认程序打开'), `远端文件菜单缺少打开入口：${fileMenu}`);
    assert.ok(fileMenu.includes('重命名') && fileMenu.includes('永久删除'), fileMenu);
    assert.doesNotMatch(fileMenu, /移至回收站|在文件夹中显示/);
    await evaluate(closeMenu);
    await openMenu('sub');
    await wait(`${menuItems}.includes('上传本地文件')`, '远端目录的上传入口');
    const dirMenu = await evaluate(menuItems);
    assert.ok(dirMenu.includes('新建文件夹') && dirMenu.includes('永久删除'), dirMenu);
    assert.doesNotMatch(dirMenu, /移至回收站|打开所在目录|作为项目开展|导入本地文件/);
    await evaluate(closeMenu);

    const references = await evaluate(
      `(async () => (await window.dela.bridge.invoke('workspace:remoteReferences', ${JSON.stringify({ projectId: entry.id, query: '' })})).map(r => r.title ?? r.key))()`,
    );
    assert.ok(references.includes('a b.txt'), `@ 候选缺少远端文件：${JSON.stringify(references)}`);
    assert.ok(
      references.includes('sub/nested.md'),
      `@ 候选缺少子目录文件：${JSON.stringify(references)}`,
    );

    // 工具写文件后主进程主动广播，目录树自动重读（watch 只盯展开的目录）。
    await remoteBackend(target).write.writeFile(`${root}/fresh.txt`, '新文件\n');
    await wait(
      `document.querySelector('[role="treeitem"][aria-label="fresh.txt"]') !== null`,
      '刷新后自动出现的远端新文件',
    );

    // Dela 之外改的远端文件（这里用一条独立的 ssh 去改），靠 helper 的 inotify watch 推回来；
    // 每轮重 touch 一次，避免「上报监视集合」和这次改动抢跑。
    const outside = `${root}/outside-watch.txt`;
    const outsideShown = `document.querySelector('[role="treeitem"][aria-label="outside-watch.txt"]') !== null`;
    let watched = false;
    for (let attempt = 0; attempt < 12 && !watched; attempt++) {
      await exec(target, `touch ${outside}`);
      await new Promise((resolve) => setTimeout(resolve, 400));
      watched = await evaluate(outsideShown);
    }
    assert.ok(watched, 'Dela 之外建的文件没有出现在目录树里（watch 没生效）');

    await evaluate(`(async () => {
      window.__term = { id: crypto.randomUUID(), data: '' };
      window.dela.bridge.subscribe('terminal:event', (event) => {
        if (event.type === 'data') window.__term.data += event.data;
      });
      await window.dela.bridge.invoke('terminal:create', {
        projectId: ${JSON.stringify(entry.id)},
        id: window.__term.id,
      });
    })()`);
    let termData = '';
    try {
      // 提示符里主目录被 bash 缩写成 ~（PS1 的 \w），所以按 ~/目录名 断言。
      const prompt = `~/${root.split('/').pop()}`;
      for (let i = 0; i < 100 && !termData.includes(prompt); i++) {
        termData = await evaluate(`window.__term.data`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (!termData.includes(prompt)) {
        const snapshots = await evaluate(
          `(async () => (await window.dela.bridge.invoke('terminal:list', ${JSON.stringify(entry.id)})).map(s => ({ exitCode: s.exitCode, tail: s.buffer.slice(-400) })))()`,
        );
        throw new Error(
          `远端终端里没等到项目目录。\n事件数据：${JSON.stringify(termData.slice(-400))}\n快照：${JSON.stringify(snapshots)}`,
        );
      }
      await evaluate(
        `window.dela.bridge.invoke('terminal:write', { id: window.__term.id, data: 'echo MARK-$(pwd)\\r' })`,
      );
      // 只认命令输出：输入回显里是 MARK-$(pwd)，展开成绝对路径的结果不会出现在回显里。
      await wait(`window.__term.data.includes('MARK-${root}')`, '远端终端执行命令的输出');
      const buffer = await evaluate(
        `(async () => (await window.dela.bridge.invoke('terminal:list', ${JSON.stringify(entry.id)})).map(s => s.buffer).join(''))()`,
      );
      assert.ok(buffer.includes(`MARK-${root}`), '终端快照里没有命令输出');
    } finally {
      await evaluate(`window.dela.bridge.invoke('terminal:close', window.__term.id)`).catch(
        () => {},
      );
    }

    // 仅在专用 SSH 环境中开启，服务端预先配置本机模拟模型，固定返回 DELA_R3_REPLY。
    if (process.env.DELA_REMOTE_AGENT_SMOKE === '1') {
      const status = () =>
        evaluate(
          `window.dela.bridge.invoke('workspace:remoteAgent', ${JSON.stringify({ projectId: entry.id, action: 'status' })})`,
        );
      assert.equal((await status()).connectionId, null);
      await evaluate(
        `document.querySelector('[aria-label="组操作"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,pointerType:'mouse'}))`,
      );
      await wait(`${menuItems}.includes('新增会话')`, '组操作菜单');
      await evaluate(
        `[...document.querySelectorAll('[role="menuitem"]')].find(el=>el.textContent.includes('新增会话')).click()`,
      );
      await wait(`document.body.innerText.includes('连接并新建对话')`, '首次连接确认');
      await shoot('agent-confirm');
      await click('连接并新建对话');
      await wait(`document.body.innerText.includes('远程已连接')`, '项目聊天标签');
      const editor = `document.querySelector('[aria-label="发送给助手"]')`;
      await wait(`!!${editor}`, '普通对话输入框');
      await evaluate(`${editor}.focus()`);
      await win.webContents.insertText('DELA_R3_USER');
      await wait(`document.querySelector('[aria-label="发送"]')?.disabled===false`, '发送已就绪');
      await clickLabel('发送');
      await wait(`document.body.innerText.includes('DELA_R3_REPLY')`, '模型回复');
      await shoot('agent-online');
      await evaluate(`${editor}.focus()`);
      await win.webContents.insertText('DELA_R3_SECRET');
      await wait(`${editor}.textContent.includes('DELA_R3_SECRET')`, '内存中的草稿');
      assert.doesNotMatch(
        await evaluate('JSON.stringify(localStorage)'),
        /DELA_R3_(USER|REPLY|SECRET)/,
      );
      await click('远程已连接');
      await click('断开连接');
      await wait(`document.body.innerText.includes('远程会话已断开')`, '离线占位');
      assert.doesNotMatch(
        await evaluate('document.body.textContent'),
        /DELA_R3_(USER|REPLY|SECRET)/,
      );
      await shoot('agent-offline');
      await click('重新连接');
      await click('连接');
      await wait(`document.body.innerText.includes('DELA_R3_REPLY')`, '重连恢复消息');
      assert.doesNotMatch(await evaluate('document.body.textContent'), /DELA_R3_SECRET/);
      await click('远程已连接');
      await click('断开连接');
      await wait(`document.body.innerText.includes('远程会话已断开')`);
    }
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify(
        {
          result: 'passed',
          profile,
          root,
          references,
          terminal: true,
          watch: true,
          preview: true,
          errors,
        },
        null,
        2,
      ),
    );
    // 先卸载工作台，避免文件监听在清理目录时再次请求列表。
    await win.loadURL('about:blank');
    await exec(target, `rm -rf -- ${quoted}`);
    fixtureRoot = null;
    win.destroy();
    app.quit();
  })
  .catch(async (error) => {
    console.error(error);
    if (fixtureRoot) await exec(target, `rm -rf -- ${shellQuote(fixtureRoot)}`).catch(() => {});
    app.exit(1);
  });
