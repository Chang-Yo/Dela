// 单次请求流式传输，完整接收后才替换目标文件。
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { app, shell } from 'electron';
import { remoteJoin } from './api';
import { helperSession } from '@dela-agent/platform/remote/helper';
import { notifyRemoteChange } from '@dela-agent/platform/remote/events';
import type { RemoteTarget } from '@dela-agent/platform/remote/transport';

export async function downloadRemoteFile(
  target: RemoteTarget,
  remotePath: string,
  localPath: string,
): Promise<void> {
  const temp = `${localPath}.${randomUUID()}.part`;
  try {
    await helperSession(target).downloadFile(remotePath, temp);
    await rename(temp, localPath);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function uploadLocalFile(
  target: RemoteTarget,
  localPath: string,
  remoteDirectory: string,
): Promise<string> {
  const remotePath = remoteJoin(remoteDirectory, basename(localPath));
  await helperSession(target).uploadFile(remotePath, localPath);
  notifyRemoteChange(remoteDirectory);
  return remotePath;
}

const openedFiles = new Set<string>();

export async function openRemoteFile(target: RemoteTarget, remotePath: string): Promise<void> {
  const directory = join(app.getPath('temp'), 'dela-remote-open');
  await mkdir(directory, { recursive: true });
  const key = createHash('sha256')
    .update(`${target.host}:${remotePath}`)
    .digest('hex')
    .slice(0, 16);
  const local = join(directory, `${key}-${basename(remotePath)}`);
  await downloadRemoteFile(target, remotePath, local);
  openedFiles.add(local);
  const error = await shell.openPath(local);
  if (error) throw new Error(`无法用系统默认程序打开：${error}`);
}

export async function closeRemoteOpens(): Promise<void> {
  const paths = [...openedFiles];
  openedFiles.clear();
  await Promise.all(paths.map((path) => rm(path, { force: true }).catch(() => {})));
}
