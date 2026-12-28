import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import { basename } from 'node:path';
import { shell, type DownloadItem, type Session } from 'electron';
import { emit } from '../../../core/ports';
import type { Handlers } from '../../../core/protocol/contract';
import { browserContract, type BrowserDownload } from '../contract';
import { browserSession } from './site-data';

// 下载跟随浏览器会话，关闭发起下载的标签后仍能查看。完整路径只留在主进程。
const downloadsKey = Symbol('browserDownloads');
interface Downloads {
  active: Map<string, DownloadItem>;
  recent: { info: BrowserDownload; path: string }[];
}

function downloads(): Downloads {
  const session = browserSession() as Session & { [downloadsKey]?: Downloads };
  return (session[downloadsKey] ??= { active: new Map(), recent: [] });
}

function downloadInfo(
  id: string,
  item: DownloadItem,
  state: BrowserDownload['state'],
): BrowserDownload {
  return {
    id,
    name: basename(item.getSavePath()) || item.getFilename(),
    received: item.getReceivedBytes(),
    total: item.getTotalBytes(),
    state,
  };
}

export function listDownloads(): BrowserDownload[] {
  const { active, recent } = downloads();
  const current = Array.from(active, ([id, item]) => {
    // updated 的 interrupted 仍可恢复，只有 done 才表示下载结束。
    const paused = item.isPaused() || item.getState() === 'interrupted';
    return downloadInfo(id, item, paused ? 'paused' : 'progressing');
  });
  return [...current.reverse(), ...recent.map(({ info }) => info)];
}

export function watchBrowserDownloads() {
  const { active, recent } = downloads();
  const publish = () => emit(browserContract, 'downloads', listDownloads());
  browserSession().on('will-download', (_event, item) => {
    const id = randomUUID();
    active.set(id, item);
    item.on('updated', publish);
    item.once('done', (_event, state) => {
      active.delete(id);
      recent.unshift({ info: downloadInfo(id, item, state), path: item.getSavePath() });
      if (recent.length > 50) recent.pop();
      publish();
    });
    publish();
  });
}

export const downloadAction: Handlers<typeof browserContract>['downloadAction'] = async ({
  id,
  action,
}) => {
  const { active, recent } = downloads();
  if (action === 'reveal') {
    const entry = recent.find(({ info }) => info.id === id && info.state === 'completed');
    if (!entry?.path) throw new Error('找不到已完成的下载');
    await access(entry.path).catch(() => {
      throw new Error('文件已移动或无法访问');
    });
    shell.showItemInFolder(entry.path);
    return;
  }
  const item = active.get(id);
  if (!item) return;
  if (action === 'pause') item.pause();
  else if (action === 'resume') item.resume();
  else if (action === 'cancel') item.cancel();
};
