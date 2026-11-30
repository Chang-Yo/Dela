import type { UncommittedChanges } from '../../protocol/changes';
import { hostPorts } from '../../ports';
import * as changes from '../changes';
import { helperSession } from '../../remote/helper';
import { resolveSessionFile } from '../session-path';
import { isRemoteSession, row, sessionCwd } from './store';

function sessionFilePath(sessionId: string, rawPath: string): string {
  const meta = row(sessionId);
  if (isRemoteSession(meta)) throw new Error('远程项目的文件不在本机，请用远端方式打开');
  return resolveSessionFile(sessionCwd(meta.project_id, meta.cwd), rawPath);
}

export function revealSessionFile(sessionId: string, path: string): void {
  hostPorts().desktop.reveal(sessionFilePath(sessionId, path));
}

export async function openSessionFile(sessionId: string, path: string): Promise<void> {
  await hostPorts().desktop.open(sessionFilePath(sessionId, path));
}

export function locateSessionFile(sessionId: string, path: string): string {
  return sessionFilePath(sessionId, path);
}

export function listSessionTurnChanges(id: string) {
  row(id);
  return changes.listTurnChanges(id);
}

export function readSessionTurnChanges(id: string, turnId: string, includeStats = false) {
  row(id);
  return changes.readTurnChanges(id, turnId, includeStats);
}

export function readSessionTurnFileChange(id: string, turnId: string, path: string) {
  row(id);
  return changes.readTurnFileChange(id, turnId, path);
}

export function readSessionUncommittedChanges(id: string) {
  const meta = row(id);
  const cwd = sessionCwd(meta.project_id, meta.cwd);
  const remote = meta.project_id && hostPorts().projects.remoteOf(meta.project_id);
  if (remote) return helperSession(remote.target).readUncommittedChanges(cwd);
  return changes.readUncommittedChanges(cwd);
}

export function readSessionUncommittedFileChange(id: string, path: string) {
  const meta = row(id);
  const cwd = sessionCwd(meta.project_id, meta.cwd);
  const remote = meta.project_id && hostPorts().projects.remoteOf(meta.project_id);
  return remote
    ? helperSession(remote.target).readUncommittedFileChange(cwd, path)
    : changes.readUncommittedFileChange(cwd, path);
}

export async function uncommittedAvailability(
  id: string,
): Promise<Pick<UncommittedChanges, 'available' | 'reason'>> {
  const meta = row(id);
  const cwd = sessionCwd(meta.project_id, meta.cwd);
  const remote = meta.project_id && hostPorts().projects.remoteOf(meta.project_id);
  if (remote) {
    const { available, reason } = await helperSession(remote.target).readUncommittedChanges(
      cwd,
      false,
    );
    return { available, reason };
  }
  return changes.probeUncommitted(cwd);
}
