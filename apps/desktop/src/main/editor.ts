import { app, BrowserWindow, dialog, ipcMain, protocol } from 'electron';
import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { realpathSync, statSync, writeFileSync } from 'node:fs';
import { implement, channelsOf } from '@dela-agent/platform/contract';
import { textDisplayOptions } from '@dela-agent/platform/protocol/files';
import {
  localFileFormat,
  readLocalText,
  textRevision,
  writeLocalText,
} from '@dela-agent/platform/data/text';
import { documentIpc, previewFileResponse } from '../modules/document';
import { editorContract, type EditorFile } from '../bootstrap/editor-contract';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'dela-resource',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

void app.whenReady().then(async () => {
  const page = join(__dirname, '../renderer/editor.html');
  const url = pathToFileURL(page).href;
  const win = new BrowserWindow({
    title: 'Dela · 编辑器',
    width: 1120,
    height: 800,
    minWidth: 360,
    minHeight: 320,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/editor.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'dela-editor',
    },
  });
  const contents = win.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.session.setPermissionRequestHandler((_web, _permission, respond) => respond(false));
  const files = new Map<string, EditorFile>();
  function authorized(id: string) {
    const file = files.get(id);
    if (!file || realpathSync(file.path) !== file.path || !statSync(file.path).isFile())
      throw new Error('请重新选择文件');
    return file;
  }
  const editor = implement(editorContract, {
    async choose(action) {
      let paths: string[];
      if (action === 'create') {
        const result = await dialog.showSaveDialog(win, {
          defaultPath: '未命名.md',
          filters: [{ name: '笔记', extensions: ['md', 'txt'] }],
        });
        if (result.canceled || !result.filePath) return [];
        writeFileSync(result.filePath, '', { flag: 'wx' });
        paths = [result.filePath];
      } else {
        const result = await dialog.showOpenDialog(win, {
          properties: ['openFile', 'multiSelections'],
        });
        if (result.canceled) return [];
        paths = result.filePaths;
      }
      return paths.map((selected) => {
        const path = realpathSync(selected);
        const existing = [...files.values()].find((file) => file.path === path);
        if (existing) return existing;
        if (!statSync(path).isFile()) throw new Error('请打开普通文件');
        const format = localFileFormat(path);
        if (format === 'binary') throw new Error('暂不支持此文件格式');
        const file = { id: randomUUID(), path, title: basename(path), format };
        files.set(file.id, file);
        return file;
      });
    },
    read(id) {
      const { format, path, title } = authorized(id);
      if (format !== 'text' && format !== 'markdown') throw new Error('此文件只提供预览');
      const value = readLocalText(path, format);
      if (value.kind !== 'text') throw new Error('文件过大或无法按 UTF-8 打开');
      return {
        format,
        title,
        text: value.text,
        revision: textRevision(value.text),
        ...textDisplayOptions(value.text, value.byteLength),
      };
    },
    save({ id, text, revision }) {
      const file = authorized(id);
      if (file.format !== 'text' && file.format !== 'markdown') throw new Error('此文件只提供预览');
      return writeLocalText(file.path, text, revision);
    },
  });
  for (const ipc of [editor, documentIpc(app.getPath('userData'))]) {
    for (const channel of channelsOf(ipc.contract)) {
      const name = channel.slice(ipc.contract.namespace.length + 1);
      ipcMain.handle(channel, (event, input: unknown) => {
        if (
          event.sender !== contents ||
          event.senderFrame !== contents.mainFrame ||
          event.senderFrame.url !== url
        )
          throw new Error('不允许的调用来源');
        return ipc.call(name, input);
      });
    }
  }
  contents.session.protocol.handle('dela-resource', async (request) => {
    const link = new URL(request.url);
    if (link.hostname !== 'editor' || !['HEAD', 'GET'].includes(request.method))
      return new Response(null, { status: 403 });
    const file = authorized(link.pathname.slice(1));
    if (file.format === 'text' || file.format === 'markdown')
      return new Response(null, { status: 403 });
    return previewFileResponse(file.path, request);
  });
  contents.on('will-prevent-unload', (event) => {
    if (
      dialog.showMessageBoxSync(win, {
        type: 'warning',
        buttons: ['返回编辑', '放弃未保存的内容'],
        defaultId: 0,
        cancelId: 0,
        message: '还有未保存的修改。关闭窗口会丢失草稿。',
      }) === 1
    )
      event.preventDefault();
  });
  await win.loadFile(page);
});
app.on('window-all-closed', () => app.quit());
