// End-to-end test in an isolated Electron profile. Signs an app with a disposable test key.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { setTimeout as wait } from 'node:timers/promises';
import { app, dialog, type BrowserWindow } from 'electron';
import { ZipFile } from 'yazl';
import { signature, signaturePath } from '@dela-agent/sdk/signing';
import type { AppInfo, AppPage } from '../src/modules/apps/contract';

const profile = mkdtempSync(join(process.env.DELA_SMOKE_TEMP ?? tmpdir(), 'dela-host-test-'));
for (const name of ['userData', 'home', 'documents'] as const) app.setPath(name, profile);
process.env.DELA_USER_DATA = profile;
process.env.PI_CODING_AGENT_DIR = join(profile, 'pi');
const root = resolve(process.argv[2] ?? '.');
app.getAppPath = () => root;
if (root.endsWith('.asar')) {
  Object.defineProperty(app, 'isPackaged', { value: true });
  Object.defineProperty(process, 'resourcesPath', { value: dirname(root) });
}
process.argv.push('--terminal-smoke-test');
const provider = 'demo.publisher';
const reader = 'demo.reader';
const key = generateKeyPairSync('ed25519').privateKey;

async function bundle(id: string, foreign = false) {
  const primary = id === provider;
  const pkg = {
    id,
    version: '1.0.0',
    apiVersion: 1,
    name: primary ? '示例目录' : '资料阅读器',
    runtime: { location: 'local', entry: 'dist/server.cjs' },
    storageScope: 'app',
    browserOrigins: ['https://example.invalid'],
    permissions: [
      'browser.session',
      'agent.files',
      'projects',
      'workspace.export',
      ...(primary
        ? ['notifications', 'library', 'tasks', 'connections.provide']
        : ['connections:demo.publisher/catalog.read']),
    ],
    contributes: {
      views: [{ id: 'main', title: '资料', entry: 'dist/index.html' }],
      projectMenu: { label: '查看资料', view: 'main' },
      primaryNavigation: { view: 'main', defaultVisible: true },
      ...(primary
        ? {
            notifications: { view: 'main' },
            tasks: { label: '示例任务来源' },
            library: {
              label: '示例资料库',
              references: true,
              linkOrigins: ['https://example.invalid'],
            },
            connections: ['catalog.read'],
          }
        : {}),
    },
  };
  const files = new Map([
    ['dela.app.json', Buffer.from(JSON.stringify(pkg))],
    ['dist/server.cjs', readFileSync('.tools/fixture-app.cjs')],
    [
      'dist/index.html',
      Buffer.from('<!doctype html><title>目录</title><script src="./app.js"></script>'),
    ],
    [
      'dist/app.js',
      Buffer.from(
        "window.onmessage=e=>{if(e.data?.type==='dela.connect')e.ports[0].postMessage({id:1,method:'backend.call',input:{method:'status'}})}",
      ),
    ],
  ]);
  const zip = new ZipFile();
  const proof = signature(files, foreign ? generateKeyPairSync('ed25519').privateKey : key);
  for (const [name, data] of files) zip.addBuffer(data, name);
  zip.addBuffer(proof, signaturePath);
  const output = buffer(zip.outputStream);
  zip.end();
  const path = join(profile, id + '.delaapp');
  writeFileSync(path, await output);
  return path;
}

async function verify(win: BrowserWindow) {
  const js = (source: string) => win.webContents.executeJavaScript(source);
  const invoke = (name: string, input?: unknown) =>
    js(`window.dela.bridge.invoke(${JSON.stringify(name)},${JSON.stringify(input)})`);
  async function until(test: () => Promise<unknown>, label: string) {
    const end = Date.now() + 12500;
    while (Date.now() < end) {
      if (await test()) return;
      await wait(65);
    }
    throw new Error(label + ' ' + (await js('document.body.innerText.slice(0,400)')));
  }
  const list = (): Promise<AppInfo[]> => invoke('apps:list');
  const primary = async () => (await list()).find((a) => a.id === provider);
  const update = (id: string, action: string, permission?: string) =>
    invoke('apps:update', { id, action, permission });
  const open = (id: string): Promise<AppPage> => invoke('apps:open', { id, view: 'main' });
  const call = (page: AppPage, method: string, input?: unknown) =>
    invoke('apps:request', { token: page.token, method, input });
  const run = (page: AppPage, method: string) => call(page, 'backend.call', { method });
  const button = `[...document.querySelectorAll('[aria-label=功能入口] button')].find(b=>b.textContent.trim()==='示例目录')`;
  await until(() => js("!!document.querySelector('[aria-label=功能入口]')"), 'main');
  assert.deepEqual(await list(), []);
  let path = await bundle(provider);
  // Mock only the user decision and file chooser, keeping signature and all host checks live.
  Object.assign(dialog, {
    showOpenDialog: async () => ({ canceled: false, filePaths: [path] }),
    showMessageBox: async () => ({ response: 1, checkboxChecked: false }),
  });
  await invoke('apps:install');
  await until(async () => !!(await primary())?.library, 'library registration');
  await until(() => js(`Boolean(${button})`), 'navigation');
  const key = (await primary())!.library!.key;
  const source = { id: provider, key };
  const items = await invoke('apps:library', source);
  assert.equal(items.length, 2);
  assert.deepEqual(items[1].links, ['https://example.invalid/item/1']);
  const references = await invoke('apps:references');
  assert.equal(references.length, 1);
  assert.equal(references[0].title, '文档.md');
  const file = { ...source, entry: 'file:1' };
  assert.equal((await invoke('apps:read', file)).text, '# Independent document');
  await assert.rejects(invoke('apps:read', { ...file, entry: 'bad' }), /路径/);
  const page = await open(provider);
  await assert.rejects(call(page, 'storage.directory'), /页面/);
  await assert.rejects(call(page, 'secrets.get', { key: 'token' }), /页面/);
  await assert.rejects(run(page, 'host.provide'), /页面/);
  await assert.rejects(run(page, 'badLogin'), /站点/);
  await assert.rejects(run(page, 'badExport'), /路径/);
  assert.equal((await run(page, 'file')).type, 'app-file');
  const state = await invoke('notifications:refresh');
  const item = state.items.find((row: { title: string }) => row.title === '示例消息');
  assert.equal(item.target.page, 'application');
  assert.equal(item.target.id, provider);
  await invoke('notifications:markRead', item.id);
  assert((await run(page, 'status')).read);
  await until(
    async () =>
      (await invoke('todo:state')).items.some(
        (item: { title: string }) => item.title === '示例任务',
      ),
    'tasks',
  );
  path = await bundle('demo.stranger', true);
  await invoke('apps:install');
  await assert.rejects(run(await open('demo.stranger'), 'ticket'), /发布者/);
  await update('demo.stranger', 'uninstall');
  path = await bundle(reader);
  await invoke('apps:install');
  await update(reader, 'revoke', 'workspace.export');
  const limited = await open(reader);
  assert.equal(await run(limited, 'canExport'), false);
  await update(reader, 'allow', 'workspace.export');
  assert.equal(await run(await open(reader), 'canExport'), true);
  await update(reader, 'revoke', 'workspace.export');
  const consumer = await open(reader);
  assert.equal(await run(consumer, 'requestExport'), true);
  assert.equal(await run(consumer, 'canExport'), true);
  assert.deepEqual(await run(consumer, 'ticket'), { catalog: 17 });
  await js(`${button}.click()`);
  await until(
    () =>
      js(
        "document.querySelector('iframe[title=示例目录]')?.getAttribute('sandbox')==='allow-scripts'",
      ),
    'sandboxed page',
  );
  const latest = await open(provider);
  await run(latest, 'logout');
  assert.deepEqual(await invoke('apps:references'), []);
  await assert.rejects(invoke('apps:read', file), /账号/);
  await assert.rejects(run(consumer, 'ticket'), /关闭|过期/);
  assert.equal((await invoke('todo:state')).items.length, 0);
  assert.equal((await invoke('notifications:state')).items.length, 0);
  await update(reader, 'uninstall');
  await update(provider, 'agentOff');
  assert.deepEqual(await invoke('apps:references'), []);
  await assert.rejects(run(await open(provider), 'file'), /Agent/);
  await update(provider, 'disable');
  await until(() => js(`!${button}`), 'remove navigation');
  await update(provider, 'uninstall');
  assert.deepEqual(await list(), []);
  console.log(
    'PASS signed apps, connection identity, sandbox, tasks, notifications, library, revocation and clean uninstall',
  );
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
createRequire(join(process.cwd(), 'package.json'))(join(root, 'out/main/index.cjs'));
