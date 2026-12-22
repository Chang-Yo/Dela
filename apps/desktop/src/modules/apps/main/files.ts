import { randomUUID } from 'node:crypto';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { constants } from 'node:fs';
import { copyFile, open, readFile, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import { dialog, shell } from 'electron';
import { z } from 'zod';
import { emit } from '@dela-agent/platform/ports';
import type { ActiveApp } from '@dela-agent/app-host';
import type { HostFile, Download } from '@dela-agent/sdk';
import { appsContract } from '../contract';
import { privateFolder, requireGrant, storage } from './access';
import type { Media } from './pages';

const filename = z
  .string()
  .max(180)
  .regex(/^[^\\/:*?"<>|\p{Cc}]+$/u)
  .refine((s) => !/[ .]$/.test(s) && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s));
const document = z.object({
  name: filename.refine((s) => /\.(?:txt|md|csv|json)$/i.test(s)),
  text: z.string().max(8 * 1024 * 1024),
});

/** Backend paths are always relative to this publisher's app data. Resolve links before opening. */
export async function appFilePath(app: ActiveApp, input: unknown): Promise<string> {
  app.signal.throwIfAborted();
  const name = z.string().min(1).max(4096).parse(input);
  if (
    isAbsolute(name) ||
    name.includes(':') ||
    name.split(/[\\/]/).some((part) => !part || part === '.' || part === '..')
  )
    throw new Error('应用文件路径无效');
  const root = await realpath(privateFolder(app, ''));
  const file = await realpath(resolve(root, name));
  const rel = relative(root, file);
  if (
    !rel ||
    isAbsolute(rel) ||
    rel.startsWith('..' + sep) ||
    rel === '..' ||
    !(await stat(file)).isFile()
  )
    throw new Error('只能访问当前应用的文件');
  app.signal.throwIfAborted();
  return file;
}

// Every reference expires with the app instance or its account, including after a restart.
const references = new Map<string, () => Promise<string>>();
export async function appResource(id: string) {
  const lookup = references.get(id);
  if (!lookup) throw new Error('应用文件已过期，请重新获取');
  return lookup();
}

export function fileReferences(app: ActiveApp) {
  const ids = new Set<string>();
  function clear() {
    for (const id of ids) references.delete(id);
    ids.clear();
  }
  app.signal.addEventListener('abort', clear, { once: true });
  return {
    clear,
    async add(path: unknown) {
      requireGrant(app, 'agent.files');
      if (!app.agent) throw new Error('此应用的 Agent 功能已关闭');
      await appFilePath(app, path);
      const id = randomUUID();
      ids.add(id);
      references.set(id, () => appFilePath(app, path));
      return { type: 'app-file', id };
    },
  };
}

interface Transfer {
  info: Download;
  stop: AbortController;
  path: string;
}
export function appFiles(
  app: ActiveApp,
  media: (url: string) => Media,
  publish: (topic: string, value: unknown) => void,
) {
  const files = new Map<string, string>();
  const downloads = new Map<string, Transfer>();
  function reference(path: string): HostFile {
    const id = randomUUID();
    files.set(id, path);
    return { id, name: basename(path) };
  }
  function file(id: unknown) {
    const path = files.get(z.uuid().parse(id));
    if (!path) throw new Error('文件授权已过期，请重新选择');
    return path;
  }

  const list = () => [...downloads.values()].map(({ info }) => info);
  const progress = () => publish('downloads', list());
  const folder = () => storage(app, 'host:downloads', 'storage.get', { key: 'download-folder' });
  async function transfer(item: Transfer, read: Media) {
    const { info, path, stop } = item;
    const signal = AbortSignal.any([app.signal, stop.signal]);
    let created = false;
    try {
      const response = await read(new Request('https://app.dela.invalid/media', { signal }));
      if (response.status !== 200 || !response.body) throw new Error('无法下载');
      info.total = Number(response.headers.get('content-length')) || 0;
      const handle = await open(path, 'wx');
      created = true;
      try {
        let last = 0;
        for await (const chunk of response.body) {
          signal.throwIfAborted();
          await handle.writeFile(chunk);
          info.received += chunk.byteLength;
          if (Date.now() - last > 300) {
            progress();
            last = Date.now();
          }
        }
        if (info.total && info.total !== info.received) throw new Error('下载中断');
      } finally {
        await handle.close();
      }
      info.state = 'completed';
    } catch {
      info.state = signal.aborted ? 'cancelled' : 'interrupted';
      if (created) await unlink(path).catch(() => {});
    }
    progress();
    publish('downloadEnded', info);
  }
  return async (method: string, input: unknown) => {
    if (method === 'workspace.pickFile') {
      requireGrant(app, 'workspace.pickFile');
      const { filePaths } = await dialog.showOpenDialog({
        title: app.manifest.name + ' · 选择要读取的文本文件',
        properties: ['openFile'],
      });
      app.signal.throwIfAborted();
      return filePaths[0] ? reference(filePaths[0]) : null;
    }
    if (method === 'workspace.readFile') {
      requireGrant(app, 'workspace.pickFile');
      const path = file(input);
      const info = await stat(path);
      if (!info.isFile() || info.size > 8 * 1024 * 1024)
        throw new Error('只能读取 8 MB 以内的文本文件');
      return readFile(path, 'utf8');
    }
    if (method === 'editor.openFile') {
      requireGrant(app, 'editor.openDocument');
      return emit(appsContract, 'openDocument', await appFilePath(app, input));
    }
    if (method === 'editor.openDocument') {
      requireGrant(app, 'editor.openDocument');
      return emit(appsContract, 'openDocument', file(input));
    }
    requireGrant(app, 'workspace.export');
    if (method === 'workspace.chooseDirectory') {
      const { filePaths } = await dialog.showOpenDialog({
        title: app.manifest.name + ' · 选择导出目录',
        properties: ['openDirectory', 'createDirectory'],
      });
      app.signal.throwIfAborted();
      return filePaths[0] ?? null;
    }
    if (method === 'workspace.exportBytes' || method === 'workspace.exportPath') {
      const { name, path, base64 } = z
        .object({
          name: filename,
          path: z.string().optional(),
          base64: z.string().max(112_000_000).optional(),
        })
        .parse(input);
      const source = method === 'workspace.exportPath' ? await appFilePath(app, path) : undefined;
      const bytes = source ? undefined : Buffer.from(z.base64().parse(base64), 'base64');
      if (bytes && bytes.length > 80 * 1024 * 1024) throw new Error('单次导出的内容不能超过 80 MB');
      const { filePath } = await dialog.showSaveDialog({
        title: app.manifest.name + ' · 导出文件',
        defaultPath: name,
      });
      if (!filePath) return null;
      app.signal.throwIfAborted();
      if (source) await copyFile(source, filePath, constants.COPYFILE_EXCL);
      else await writeFile(filePath, bytes!, { flag: 'wx' });
      return reference(filePath);
    }
    if (method === 'workspace.exportFile') {
      const { name, text } = document.parse(input);
      const { filePath } = await dialog.showSaveDialog({
        title: app.manifest.name + ' · 导出文件',
        defaultPath: name,
      });
      if (!filePath) return null;
      app.signal.throwIfAborted();
      await writeFile(filePath, text, { flag: 'wx' });
      return reference(filePath);
    }
    if (method === 'workspace.exportFiles') {
      const entries = z.array(document).min(1).max(100).parse(input);
      const { filePaths } = await dialog.showOpenDialog({
        title: app.manifest.name + ' · 导出 ' + entries.length + ' 个文件',
        properties: ['openDirectory', 'createDirectory'],
      });
      const directory = filePaths[0];
      if (!directory) return null;
      const saved: HostFile[] = [];
      for (const { name, text } of entries) {
        app.signal.throwIfAborted();
        const path = join(directory, name);
        try {
          await writeFile(path, text, { flag: 'wx' });
          saved.push(reference(path));
        } catch {
          continue;
        }
      }
      return saved;
    }
    if (method === 'downloads.list') return list();
    if (method === 'downloads.folder') return folder() ?? '';
    if (method === 'downloads.chooseFolder') {
      const { filePaths } = await dialog.showOpenDialog({
        title: app.manifest.name + ' · 设置下载目录',
        properties: ['openDirectory', 'createDirectory'],
      });
      app.signal.throwIfAborted();
      if (filePaths[0])
        storage(app, 'host:downloads', 'storage.set', {
          key: 'download-folder',
          value: filePaths[0],
        });
      return folder() ?? '';
    }
    if (method === 'downloads.start') {
      const { name, url } = z
        .object({ name: filename.refine((s) => s.endsWith('.mp4')), url: z.string() })
        .parse(input);
      const read = media(url);
      const directory = folder();
      const path = directory
        ? join(directory, name)
        : (
            await dialog.showSaveDialog({
              defaultPath: name,
              title: app.manifest.name + ' · 保存录像',
            })
          ).filePath;
      if (!path) return;
      app.signal.throwIfAborted();
      const info: Download = {
        id: randomUUID(),
        name,
        received: 0,
        total: 0,
        state: 'progressing',
      };
      const item = { stop: new AbortController(), info, path };
      downloads.set(info.id, item);
      progress();
      void transfer(item, read);
      return;
    }
    const item = downloads.get(z.uuid().parse(input));
    if (!item) throw new Error('未找到下载记录');
    if (method === 'downloads.cancel') return item.stop.abort();
    if (method === 'downloads.reveal' && item.info.state === 'completed')
      return shell.showItemInFolder(item.path);
    throw new Error('无法执行文件操作');
  };
}
