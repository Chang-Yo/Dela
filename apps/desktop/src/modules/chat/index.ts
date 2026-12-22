import { defineModule } from '../../../../../host/module';
import { deleteChatCommand, saveChatCommand } from '@dela-agent/harness/chat-commands';
import {
  readChatMediaBytes,
  stageChatAttachmentPath,
  stageChatMediaFiles,
} from '@dela-agent/harness/media';
import {
  archiveProjectSessions,
  deleteSession,
  updateSessionVisibility,
} from '@dela-agent/harness/commands';
import {
  locateSessionFile,
  openSessionFile,
  readSessionUncommittedChanges,
  readSessionUncommittedFileChange,
  revealSessionFile,
  uncommittedAvailability,
} from '@dela-agent/harness/session-files';
import { archivedSessions, preloadPi } from '@dela-agent/harness/sessions';
import { exportSession } from '@dela-agent/harness/session-export';
import { hostPorts } from '@dela-agent/platform/ports';
import { implement } from '@dela-agent/platform/contract';
import { parseRemoteSession } from '@dela-agent/platform/protocol/agent';
import { openInVsCode, updateRemoteSession } from '../workspace';
import { chatContract } from './contract';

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
    archived: withPi(archivedSessions),
    update: withPi(({ id, patch }) => {
      const remote = parseRemoteSession(id);
      if (remote) return updateRemoteSession(remote.projectId, remote.sessionId, patch);
      updateSessionVisibility(id, patch);
    }),
    archiveProject: withPi(archiveProjectSessions),
    export: (id) => exportSession(id, hostPorts().workspaceClient()),
    remove: withPi(async (id) => {
      if (!archivedSessions().some((session) => session.id === id))
        throw new Error('请先归档，再从设置中永久删除');
      await deleteSession(id);
    }),
    readOriginalImageBase64: (id) => readChatMediaBytes(id).toString('base64'),
    attachFile: stageChatAttachmentPath,
    pickMedia: async () => {
      const owner = hostPorts().workspaceClient();
      return owner ? stageChatMediaFiles(await hostPorts().desktop.pickFiles(owner)) : [];
    },
    saveCommand: saveChatCommand,
    deleteCommand: deleteChatCommand,
    locateFile: ({ sessionId, path }) => locateSessionFile(sessionId, path),
    openInVsCode: ({ sessionId, path }) => openInVsCode(locateSessionFile(sessionId, path)),
    revealFile: ({ sessionId, path }) => revealSessionFile(sessionId, path),
    openFile: ({ sessionId, path }) => openSessionFile(sessionId, path),
    readUncommittedChanges: readSessionUncommittedChanges,
    readUncommittedFileChange: ({ sessionId, path }) =>
      readSessionUncommittedFileChange(sessionId, path),
    uncommittedAvailability,
  }),
});
