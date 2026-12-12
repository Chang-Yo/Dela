import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, posix, relative, sep } from 'node:path';
import { emit, hostPorts, type RemoteProject } from '../../../core/ports';
import { helperSession } from '../../../core/remote/helper';
import { notifyRemoteChange } from '../../../core/remote/events';
import { remoteNodeId } from '../../remotes/contract';
import { workspaceContract, parseRemoteNodeId, type MomentTarget } from '../contract';
import { workspaceFilePath } from './api';

async function remoteMomentEntries(project: RemoteProject) {
  const helper = helperSession(project.target);
  const entries = await helper.list(project.path);
  const directory = entries.find((entry) => entry.name === 'Moments');
  if (!directory) return [];
  if (!directory.directory) throw new Error('Moments 必须是项目内的普通目录');
  return helper.list(posix.join(project.path, 'Moments'));
}

export async function moments(target: MomentTarget) {
  const ownerId =
    target.projectId ?? (target.entryId && parseRemoteNodeId(target.entryId)?.projectId);
  const remote = ownerId ? hostPorts().projects.remoteOf(ownerId) : null;
  if (remote) {
    const entries = await remoteMomentEntries(remote);
    const notes = entries
      .filter((file) => !file.directory && /\.md$/i.test(file.name))
      .map((file) => ({
        id: remoteNodeId(remote.id, posix.join(remote.path, 'Moments', file.name)),
        name: file.name,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    return { projectId: remote.id, notes, reason: null };
  }
  const projects = hostPorts().projects.local();
  let project = target.projectId
    ? projects.find((item) => item.id === target.projectId)
    : undefined;
  if (
    !project &&
    target.entryId &&
    !target.entryId.startsWith('source:') &&
    !parseRemoteNodeId(target.entryId)
  ) {
    const path = await workspaceFilePath(target.entryId);
    project = projects
      .filter((item) => {
        const suffix = relative(item.path, path);
        return !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith(`..${sep}`);
      })
      .sort((a, b) => b.path.length - a.path.length)[0];
  }
  if (!project)
    return {
      projectId: null,
      notes: [],
      reason: '添加到项目后可使用随记',
    };
  const directory = join(project.path, 'Moments');
  if (existsSync(directory)) {
    const suffix = relative(realpathSync(project.path), realpathSync(directory));
    if (isAbsolute(suffix) || suffix === '..' || suffix.startsWith(`..${sep}`))
      throw new Error('Moments 必须位于项目目录内');
  }
  const notes = existsSync(directory)
    ? readdirSync(directory, { withFileTypes: true })
        .filter((file) => file.isFile() && /\.md$/i.test(file.name))
        .map((file) => ({ id: join(directory, file.name), name: file.name }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    : [];
  return { projectId: project.id, notes, reason: null };
}

export async function createMoment(projectId: string) {
  const remote = hostPorts().projects.remoteOf(projectId);
  if (remote) {
    const entries = new Set((await remoteMomentEntries(remote)).map((entry) => entry.name));
    let name = 'Note.md';
    for (let index = 1; entries.has(name); index++) name = `Note-${index}.md`;
    const directory = posix.join(remote.path, 'Moments');
    const path = posix.join(directory, name);
    await helperSession(remote.target).writeFile(path, '', true);
    notifyRemoteChange(remote.path);
    notifyRemoteChange(directory);
    return { id: remoteNodeId(remote.id, path), name };
  }
  const state = await moments({ projectId });
  if (!state.projectId) throw new Error(state.reason!);
  const project = hostPorts()
    .projects.local()
    .find((item) => item.id === projectId)!;
  const directory = join(project.path, 'Moments');
  mkdirSync(directory, { recursive: true });
  for (let index = 0; ; index++) {
    const path = join(directory, index ? `Note-${index}.md` : 'Note.md');
    try {
      writeFileSync(path, '', { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    emit(workspaceContract, 'changed', [path]);
    return { id: path, name: basename(path) };
  }
}
