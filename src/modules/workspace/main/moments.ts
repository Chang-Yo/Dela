import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { emit, hostPorts } from '../../../core/ports';
import { workspaceContract, parseRemoteNodeId, type MomentTarget } from '../contract';
import { workspaceFilePath } from './api';

export async function moments(target: MomentTarget) {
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
      reason:
        target.projectId || (target.entryId && parseRemoteNodeId(target.entryId))
          ? '远程项目暂不支持创建随记文件'
          : '添加到项目后可使用随记',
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
