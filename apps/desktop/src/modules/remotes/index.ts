// 远程连接：SSH 连接的登记、探测、目录浏览与 helper 通道状态；远程执行后端在 @dela-agent/platform/remote。
import { defineModule } from '../../../../../host/module';
import {
  helperSession,
  helperStates,
  onHelperState,
  retryHelper,
} from '@dela-agent/platform/remote/helper';
import { emit } from '@dela-agent/platform/ports';
import { implement } from '@dela-agent/platform/contract';
import { remotesContract } from './contract';
import { remotesSchema } from './data/schema';
import { pickKeyFile } from './main/actions';
import {
  browseRemote,
  configHostCandidates,
  createRemoteDirectory,
  listRemotes,
  prepareRemote,
  probeConnection,
  remoteById,
  removeRemote,
  saveRemote,
  targetOf,
} from './main/api';

export { remoteById, remoteJoin, targetOf, withinRemoteRoot } from './main/api';
export {
  readRemoteDocument,
  remoteDocumentMime,
  saveRemoteDocument,
  saveRemoteImage,
} from './main/documents';
export {
  closeAllPortTunnels,
  closeRemotePort,
  openRemotePort,
  remotePortsState,
} from './main/ports';
export {
  closeRemoteOpens,
  downloadRemoteFile,
  openRemoteFile,
  uploadLocalFile,
} from './main/transfer';

const targetById = (id: string) => targetOf(remoteById(id));

export const remotesModule = defineModule({
  id: 'remotes',
  schema: remotesSchema,
  ipc: implement(remotesContract, {
    list: listRemotes,
    save: saveRemote,
    remove: removeRemote,
    probe: probeConnection,
    browse: ({ draft, path }) => browseRemote(draft, path),
    mkdir: ({ draft, parent, name }) => createRemoteDirectory(draft, parent, name),
    pickKey: pickKeyFile,
    configHosts: configHostCandidates,
    // 引导可能要几秒到几十秒（首次要传产物），进度只能推着走，主进程不记状态。
    prepare: (draft) =>
      prepareRemote(draft, (progress) => emit(remotesContract, 'setupProgress', progress)),
    helperStates,
    tasks: (id) => helperSession(targetById(id)).listTasks(),
    cancelTask: ({ remoteId, taskId }) => helperSession(targetById(remoteId)).cancelTask(taskId),
    retry: (id) => retryHelper(targetById(id)),
  }),
  register() {
    onHelperState((states) => emit(remotesContract, 'helperState', states));
  },
});
