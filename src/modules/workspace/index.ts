// 工作区：项目与资料条目、本地与远程目录树、文件读写和工作台布局；其他模块可提供预览协议。
import { defineModule } from '../../app/module';
export { remoteAgentCall, updateRemoteSession } from './main/remote-agent';
import {
  remoteCommand,
  remoteAgent,
  disconnectRemote,
  disconnectAllRemoteAgents,
} from './main/remote-agent';
import { moments, createMoment } from './main/moments';
import { invalidateSessions } from '@dela/harness/runs';
import { registerResourceResolver } from '@dela/harness/resources';
import { onRemoteChange } from '@dela/platform/remote/events';
import { emit } from '@dela/platform/ports';
import { registerContextDirectory } from '@dela/harness/context-directories';
import { implement } from '@dela/platform/contract';
import {
  closeRemotePort,
  openRemoteFile,
  openRemotePort,
  readRemoteDocument,
  saveRemoteDocument,
  saveRemoteImage,
  remotePortsState,
} from '../remotes';
import { remoteNodeId } from '../remotes/contract';
import { hiddenWorkspaceNames, parseRemoteNodeId, workspaceContract } from './contract';
import { workspaceSchema } from './data/schema';
import { registerSearchProvider } from '../search';
import {
  chooseDirectory,
  downloadRemote,
  listRemote,
  openFile,
  openLocal,
  pickImportFiles,
  pickProjectFolder,
  remotePathIn,
  remoteReferences,
  searchRemote,
  remoteTargetOf,
  searchLocal,
  watchRemote,
  workspaceState,
} from './main/actions';
import { registerWorkspaceTools } from './main/agent';
import {
  createWorkspaceEntry,
  copyWorkspaceEntry,
  inspectWorkspaceEntry,
  importRemoteProject,
  importWorkspaceFiles,
  linkProjectFolder,
  readWorkspaceEntry,
  removeWorkspaceEntry,
  resolveDocumentLink,
  saveNoteImage,
  saveWorkspaceNote,
  updateWorkspaceEntry,
  workspaceRootDirectory,
} from './main/api';
import { loadWorkspaceLayout, saveWorkspaceLayout } from './main/layout';
import { listLocalDirectory, localEntryAncestors, searchLocalWorkspace } from './main/local-tree';
import {
  openProjectDirectory,
  projectGitBranch,
  projectGitBranches,
  projectGitCheckout,
} from './main/project';
import { chatSearch, projectSearch } from './main/search';
import { workspaceResourceResolver } from './main/read-resource';

export {
  createWorkspaceEntry,
  entry,
  getWorkspaceState,
  idSchema,
  importRemoteProject,
  importWorkspaceFiles,
  localExportDirectory,
  projectLocation,
  readWorkspaceEntry,
  remoteProjectIds,
  remoteProjectOf,
  removeWorkspaceEntry,
  saveWorkspaceNote,
  updateWorkspaceEntry,
  workspaceFilePath,
  workspaceProjects,
  workspaceRootDirectory,
} from './main/api';
export {
  documentHint,
  readDocument,
  readResourceTool,
  workspaceResourceResolver,
} from './main/read-resource';
export { readWorkspaceResource, type ResourceContent } from './main/resources';
export { attachContextMenu } from './main/context-menu';
export { availablePath, diskName } from './main/disk-name';
export { localFileFormat, textRevision } from '@dela/platform/data/text';
export { openInVsCode } from './main/project';
export {
  previewFileResponse,
  registerPreviewHost,
  registerPreviewProtocol,
  registerPreviewScheme,
} from './main/preview';

export const workspaceModule = defineModule({
  id: 'workspace',
  schema: workspaceSchema,
  ipc: implement(workspaceContract, {
    moments,
    createMoment,
    state: workspaceState,
    searchLocal: ({ rootId, query }) => searchLocal(rootId, query),
    localReferenceFiles: async (cwd) =>
      (await searchLocalWorkspace(cwd, '')).filter((item) => item.kind === 'file'),
    localAncestors: localEntryAncestors,
    create: createWorkspaceEntry,
    inspectEntry: inspectWorkspaceEntry,
    resolveDocumentLink,
    listDirectory: async (id) => {
      const item = id ? await inspectWorkspaceEntry(id) : null;
      if (!item?.remoteId) return listLocalDirectory(id);
      const remote = parseRemoteNodeId(item.id);
      const projectId = remote?.projectId ?? item.id;
      const parent = item.path!;
      return (await listRemote(projectId, parent))
        .filter((child) => !hiddenWorkspaceNames.has(child.name))
        .map((child) => ({
          id: remoteNodeId(projectId, child.path),
          parentId: item.id,
          path: child.path,
          name: child.name,
          kind: child.directory ? ('folder' as const) : ('file' as const),
          remoteId: item.remoteId,
          updatedAt: '',
        }));
    },
    update: async ({ id, patch }) => {
      const result = await updateWorkspaceEntry(id, patch);
      invalidateSessions();
      return result;
    },
    remove: async (id) => {
      await removeWorkspaceEntry(id);
      disconnectRemote(id);
      invalidateSessions();
    },
    read: (id) => {
      const remote = parseRemoteNodeId(id);
      if (!remote) return readWorkspaceEntry(id);
      const { target, root } = remoteTargetOf(remote.projectId);
      return readRemoteDocument(remote.projectId, target, remotePathIn(root, remote.path));
    },
    saveNote: ({ id, text, revision }) => {
      const remote = parseRemoteNodeId(id);
      if (!remote) return saveWorkspaceNote(id, text, revision);
      const { target, root } = remoteTargetOf(remote.projectId);
      return saveRemoteDocument(target, remotePathIn(root, remote.path), text, revision);
    },
    saveNoteImage: ({ id, name, bytes }) => {
      const remote = parseRemoteNodeId(id);
      if (!remote) return saveNoteImage(id, name, bytes);
      const { target, root } = remoteTargetOf(remote.projectId);
      return saveRemoteImage(target, remotePathIn(root, remote.path), name, bytes);
    },
    openProjectDirectory: ({ id, target }) => openProjectDirectory(id, target),
    projectBranch: projectGitBranch,
    projectBranches: projectGitBranches,
    switchProjectBranch: ({ id, branch }) => projectGitCheckout(id, branch),
    importFiles: async ({ parentId, kind }) => {
      const paths = await pickImportFiles(kind, parentId);
      if (paths.length) await importWorkspaceFiles(parentId, paths);
    },
    copyEntry: ({ id, parentId }) => copyWorkspaceEntry(id, parentId),
    importDroppedFiles: async ({ parentId, paths }) => {
      await importWorkspaceFiles(parentId, paths);
    },
    importProjectFolder: async () => {
      const path = await pickProjectFolder();
      return path ? linkProjectFolder(path) : null;
    },
    importRemoteProject: async ({ remoteId, path, name }) => {
      const created = await importRemoteProject(remoteId, path, name);
      invalidateSessions();
      return created;
    },
    downloadRemoteFile: ({ projectId, path }) => downloadRemote(projectId, path),
    openRemoteFile: async ({ projectId, path }) => {
      const { target, root } = remoteTargetOf(projectId);
      await openRemoteFile(target, remotePathIn(root, path));
    },
    remoteAgent,
    remoteCommand,
    remotePorts: (projectId) => remotePortsState(remoteTargetOf(projectId).target),
    openRemotePort: async ({ projectId, port }) => ({
      localPort: await openRemotePort(remoteTargetOf(projectId).target, port),
    }),
    closeRemotePort: ({ projectId, port }) =>
      closeRemotePort(remoteTargetOf(projectId).target, port),
    watchRemoteDirectories: ({ projectId, paths }) => watchRemote(projectId, paths),
    remoteReferences: ({ projectId, query }) => remoteReferences(projectId, query),
    searchRemote: ({ projectId, query }) => searchRemote(projectId, query),
    openLocal,
    openFile,
    chooseDirectory,
    layout: loadWorkspaceLayout,
    saveLayout: ({ projectId, layout }) => saveWorkspaceLayout(projectId, layout),
  }),
  start: () => disconnectAllRemoteAgents,
  register() {
    registerWorkspaceTools();
    registerResourceResolver('workspace', workspaceResourceResolver);
    registerContextDirectory({
      id: 'workspace',
      label: 'Workspace files',
      directory: workspaceRootDirectory,
    });
    registerSearchProvider(projectSearch);
    registerSearchProvider(chatSearch);
    onRemoteChange((path) => emit(workspaceContract, 'remoteChange', path));
  },
});

export { upgradeProjectFiles } from './data/upgrade-project-files';
