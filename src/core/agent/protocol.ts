// Agent 协议接入：复用契约入参校验，将协议请求交给会话与任务实现。
import { AGENT_PROTOCOL_VERSION, agentContract } from '../protocol/agent';
import { implement } from '../protocol/contract';
import { listChatCommands } from './chat-commands';
import { readChatMediaPreview, releaseChatMedia, stageChatMedia } from './media';
import { usableLlmProviders } from './providers';
import {
  forkSession,
  newSession,
  openSession,
  runSessionCommand,
  setSessionEffort,
  setSessionModel,
} from './session/commands';
import {
  listSessionTurnChanges,
  readSessionTurnChanges,
  readSessionTurnFileChange,
} from './session/files';
import { askSession, cancelRun, withdrawQueued } from './session/run';
import { listChildSessions, listSessions } from './session/store';
import {
  askSidechat,
  cancelSidechat,
  closeSidechat,
  createSidechat,
  keepSidechat,
  openSidechat,
} from './sidechat';
import { stopTask, stopUserTask, taskRunning } from './tasks';

export const agentProtocol = implement(agentContract, {
  handshake: ({ protocolVersion }) => {
    if (protocolVersion !== AGENT_PROTOCOL_VERSION)
      throw new Error(
        `协议版本不一致（本机 ${AGENT_PROTOCOL_VERSION}，对方 ${protocolVersion}），请把两端升级到最新版`,
      );
    return { protocolVersion: AGENT_PROTOCOL_VERSION };
  },
  'list-sessions': ({ projectId, query }) => listSessions(projectId, query),
  'create-session': ({ projectId, fresh }) => newSession(projectId, fresh),
  'open-session': ({ sessionId }) => openSession(sessionId),
  ask: ({ sessionId, ...input }) => askSession(sessionId, input),
  // 后台子 Agent 的会话页停止与任务面板一样，记为用户停止。
  'cancel-run': ({ sessionId }) => {
    if (!taskRunning(sessionId)) return cancelRun(sessionId);
    stopTask(sessionId, 'user');
    return null;
  },
  'withdraw-queued': ({ sessionId }) => withdrawQueued(sessionId),
  'stop-task': ({ sessionId, taskId }) => stopUserTask(sessionId, taskId),
  fork: ({ sessionId, entryId }) => forkSession(sessionId, entryId),
  'list-models': () => usableLlmProviders().map(({ id, name, models }) => ({ id, name, models })),
  'set-model': ({ sessionId, providerId, model }) => setSessionModel(sessionId, providerId, model),
  'set-effort': ({ sessionId, level }) => setSessionEffort(sessionId, level),
  'list-commands': listChatCommands,
  'run-command': ({ sessionId, name, args }) => runSessionCommand(sessionId, name, args),
  'create-sidechat': ({ parentId }) => createSidechat(parentId),
  'list-sidechats': ({ parentId }) => listChildSessions(parentId, 'sidechat'),
  'open-sidechat': ({ parentId }) => openSidechat(parentId),
  'ask-sidechat': ({ parentId, ...input }) => askSidechat(parentId, input),
  'cancel-sidechat': ({ parentId }) => cancelSidechat(parentId),
  'close-sidechat': ({ parentId }) => closeSidechat(parentId),
  'keep-sidechat': ({ parentId }) => keepSidechat(parentId),
  'stage-media': ({ name, bytes }) => {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return stageChatMedia(name, Buffer.from(view.buffer, view.byteOffset, view.byteLength));
  },
  'read-media-preview': ({ id }) => readChatMediaPreview(id),
  'release-media': ({ ids }) => releaseChatMedia(ids),
  'list-turn-changes': ({ sessionId }) => listSessionTurnChanges(sessionId),
  'read-turn-changes': ({ sessionId, turnId, includeStats }) =>
    readSessionTurnChanges(sessionId, turnId, includeStats),
  'read-turn-file-change': ({ sessionId, turnId, path }) =>
    readSessionTurnFileChange(sessionId, turnId, path),
});
