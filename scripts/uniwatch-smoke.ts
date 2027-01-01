// 验证 @uni-watch/core 与 @uni-watch/core/electron 在 Electron 主进程中的零模型启动与隔离渲染。
import { app, BrowserWindow, session as electronSession } from 'electron';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve('.');
const profile = mkdtempSync(join(tmpdir(), 'dela-uniwatch-smoke-'));
(app as typeof app & { setAppPath(path: string): void }).setAppPath(root);
for (const name of ['userData', 'documents', 'home'] as const) app.setPath(name, profile);

const timeout = setTimeout(() => app.exit(1), 30000);
app.whenReady().then(async () => {
  let exitCode = 1;
  try {
    const [{ createTrackerEngine }, { createElectronPageRenderer }] = await Promise.all([
      import('@uni-watch/core'),
      import('@uni-watch/core/electron'),
    ]);

    const trackerEngine = createTrackerEngine({
      dbPath: join(profile, 'uniwatch-smoke.sqlite'),
      parseWorkerMode: 'inline',
    });
    await trackerEngine.start();
    const subs = await trackerEngine.listSubscriptions();
    assert.ok(Array.isArray(subs), 'UniWatch SQLite smoke check failed');
    const topic = await trackerEngine.createTopicAlert({
      name: 'Smoke Topic',
      queryText: '奖学金 OR 选课',
    });
    const preview = await trackerEngine.previewTopicAlert(topic.queryText);
    assert.ok(Array.isArray(preview), 'UniWatch topic alert preview smoke check failed');
    const feed = await trackerEngine.exportCombinedFeed('jsonfeed', {
      includeAuthenticated: false,
    });
    assert.ok(
      typeof feed === 'object' && Array.isArray(feed.items),
      'UniWatch JSON Feed export smoke check failed',
    );
    await trackerEngine.pauseAndShutdown();

    const electronSessions = new Map<object, Electron.Session>();
    const renderer = createElectronPageRenderer({
      settleDelayMs: 50,
      timeoutMs: 8000,
      async createEphemeralSession(partition) {
        const isolated = electronSession.fromPartition(partition);
        const handle = { clearStorageData: () => isolated.clearStorageData() };
        electronSessions.set(handle, isolated);
        return handle;
      },
      async createWindow(windowOptions) {
        const rawSession = electronSessions.get(windowOptions.webPreferences.session);
        assert.ok(rawSession, 'Smoke renderer session missing');
        const renderWin = new BrowserWindow({
          show: false,
          webPreferences: {
            sandbox: windowOptions.webPreferences.sandbox,
            contextIsolation: windowOptions.webPreferences.contextIsolation,
            nodeIntegration: windowOptions.webPreferences.nodeIntegration,
            javascript: windowOptions.webPreferences.javascript,
            session: rawSession,
          },
        });
        return {
          loadURL: (url) => renderWin.loadURL(url),
          webContents: {
            executeJavaScript: (code) => renderWin.webContents.executeJavaScript(code),
          },
          destroy: () => {
            if (!renderWin.isDestroyed()) renderWin.destroy();
          },
        };
      },
    });

    const renderedHtml = await renderer.render({
      url:
        'data:text/html,' +
        encodeURIComponent(
          '<!doctype html><html><body><div id="root"></div><script>document.getElementById("root").textContent="UNIWATCH_CSR_OK";</script></body></html>',
        ),
      stage: 'discover',
      html: '<html></html>',
      signal: new AbortController().signal,
    });
    assert.ok(renderedHtml.includes('UNIWATCH_CSR_OK'), 'UniWatch CSR smoke check failed');

    console.log('UniWatch smoke passed: SQLite WAL zero-LLM engine and isolated Electron CSR.');
    exitCode = 0;
  } catch (error) {
    console.error(error);
  } finally {
    clearTimeout(timeout);
    if (process.platform !== 'win32') rmSync(profile, { recursive: true, force: true });
    app.exit(exitCode);
  }
});
