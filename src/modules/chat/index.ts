import { posix } from 'node:path';
import { defineModule } from '../../app/module';
import { deleteChatCommand, saveChatCommand } from '../../core/agent/chat-commands';
import {
  readChatMediaBytes,
  stageChatAttachmentPath,
  stageChatMediaFiles,
} from '../../core/agent/media';
import { resolveSessionFile } from '../../core/agent/session-path';
import {
  archiveProjectSessions,
  deleteSession,
  updateSessionVisibility,
} from '../../core/agent/session/commands';
import {
  locateSessionFile,
  openSessionFile,
  readSessionUncommittedChanges,
  readSessionUncommittedFileChange,
  revealSessionFile,
  uncommittedAvailability,
} from '../../core/agent/session/files';
import {
  archivedSessions,
  listSessions,
  preloadPi,
  row,
  sessionCwd,
  sessionTabInfo,
} from '../../core/agent/session/store';
import { sessionSkills } from '../../core/agent/session/run';
import { exportSession } from '../../core/agent/session-export';
import { hostPorts } from '../../core/ports';
import { implement } from '../../core/protocol/contract';
import { remoteNodeId, withinRemotePath } from '../remotes/contract';
import { openInVsCode } from '../workspace';
import { chatContract } from './contract';
import { selectionHandlers } from './main/selection';

/** 会话列表读写依赖 Pi 的会话存储，首次调用前要先装载。 */
function withPi<I, O>(fn: (input: I) => O | Promise<O>): (input: I) => Promise<O> {
  return async (input) => {
    await preloadPi();
    return fn(input);
  };
}

export const chatModule = defineModule({
  id: 'chat',
  ipc: implement(chatContract, {
    ...selectionHandlers,
    tabInfo: sessionTabInfo,
    archived: withPi(archivedSessions),
    referenceSessions: (id) => listSessions(row(id).project_id, '', 'all'),
    sessionSkills,
    update: withPi(({ id, patch }) => updateSessionVisibility(id, patch)),
    archiveProject: withPi(archiveProjectSessions),
    export: (id) => exportSession(id, hostPorts().workspaceClient()),
    remove: withPi(async (id) => {
      if (!archivedSessions().some((session) => session.id === id))
        throw new Error('请先归档，再从设置中永久删除');
      return deleteSession(id);
    }),
    readOriginalImageBase64: (id) => readChatMediaBytes(id).toString('base64'),
    attachFile: stageChatAttachmentPath,
    pickMedia: async () => {
      const owner = hostPorts().workspaceClient();
      return owner ? stageChatMediaFiles(await hostPorts().desktop.pickFiles(owner)) : [];
    },
    saveCommand: saveChatCommand,
    deleteCommand: deleteChatCommand,
    locateFile: ({ sessionId, path }) => {
      const meta = row(sessionId);
      const remote = meta.project_id && hostPorts().projects.remoteOf(meta.project_id);
      if (!remote) return resolveSessionFile(sessionCwd(meta.project_id, meta.cwd), path);
      const target = posix.resolve(meta.cwd ?? remote.path, path);
      if (!withinRemotePath(remote.path, target)) throw new Error('只能访问远程项目目录之内的路径');
      return remoteNodeId(remote.id, target);
    },
    openInVsCode: ({ sessionId, path }) => openInVsCode(locateSessionFile(sessionId, path)),
    revealFile: ({ sessionId, path }) => revealSessionFile(sessionId, path),
    openFile: ({ sessionId, path }) => openSessionFile(sessionId, path),
    readUncommittedChanges: readSessionUncommittedChanges,
    readUncommittedFileChange: ({ sessionId, path, oldPath }) =>
      readSessionUncommittedFileChange(sessionId, path, oldPath),
    uncommittedAvailability,
  }),
});
