// agent 域入口：注册 Agent 协议与桌面私有的 llm、capabilities 契约；会话的桌面操作在 modules/chat。
import { ipcMain, shell } from 'electron';
import { dirname } from 'node:path';
import { z } from 'zod';
import { checkWorkspaceSender } from './window';
import { deleteLlmProvider } from '../../core/agent/llm-config';
import {
  listLlmProviders,
  saveLlmProvider,
  setLlmProviderEnabled,
  verifyLlm,
  verifyLlmModel,
} from '../../core/agent/providers';
import { agentContract } from '../../core/protocol/agent';
import { capabilitiesContract } from '../../core/protocol/capabilities';
import { channelsOf, implement, type Contract } from '../../core/protocol/contract';
import { llmContract } from '../../core/protocol/llm';
import { agentProtocol } from '../../core/agent/protocol';
import {
  hasLiveSessions as hasLiveMainSessions,
  invalidateSessions,
  invalidateEmptySessions,
  shutdownSessions as shutdownMainSessions,
} from '../../core/agent/session/run';
import { preloadPi } from '../../core/agent/session/store';
import { emit, hostPorts } from '../../core/ports';
import { ConfigFileError, watchConfigFiles, type ConfigFileName } from '../../core/config-files';
import { hasSidechats, shutdownSidechats } from '../../core/agent/sidechat';
import { gcChatMedia } from '../../core/agent/media';
import {
  findSkill,
  listSkills,
  readSkill,
  revealSkill,
  setSkillEnabled,
} from '../../core/capabilities/skills';
import {
  hasDocumentToken,
  removeDocumentToken,
  saveDocumentToken,
} from '../../core/capabilities/documents';
import { remoteById, targetOf } from '../../modules/remotes';
import { uploadSkillToRemote } from '../../core/remote/context';
import { remoteProjectOf } from '../../modules/workspace';
import {
  addMcpServer,
  cancelMcpSignIn,
  listMcpServers,
  mcpServerInputSchema,
  mcpServerPatchSchema,
  refreshMcpServer,
  removeMcpServer,
  signInMcpServer,
  signOutMcpServer,
  updateMcpServer,
} from '../../core/capabilities/mcp';
import {
  domainTools,
  listBuiltinCapabilities,
  setBuiltinCapabilities,
} from '../../core/capabilities/tools';
import { readSubagentLimit, setSubagentLimit } from '../../core/agent/subagent';
import { llmCatalog, loadPi } from '../../core/agent/pi';
import {
  listWebSearchEntries,
  listWebSearchKeySources,
  listWebSearchOptions,
  readWebSearchKey,
  removeWebSearchEntry,
  saveWebSearchEntry,
  selectWebSearchEntry,
  webSearchEntryInputSchema,
} from '../../core/capabilities/web-search';

export { gcChatMedia, hasLiveSessions, invalidateSessions, loadPi, shutdownSessions };

function hasLiveSessions() {
  return hasLiveMainSessions() || hasSidechats();
}

async function shutdownSessions(timeoutMs: number) {
  await Promise.race([
    Promise.all([shutdownMainSessions(timeoutMs), shutdownSidechats()]),
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

function invalidating<T>(fn: () => T): T {
  const result = fn();
  if (result instanceof Promise) return result.finally(invalidateSessions) as T;
  invalidateSessions();
  return result;
}

function changingCatalog<T>(fn: () => Promise<T>): Promise<T> {
  return fn().finally(invalidateEmptySessions);
}

function changingWebSearch<T>(fn: () => T): T {
  const result = invalidating(fn);
  emit(capabilitiesContract, 'webSearchChanged', undefined);
  return result;
}

// 提供商配置只影响用它的会话；停用与删除也一样，那些会话下次使用时会提示另选模型。
const llm = implement(llmContract, {
  catalog: llmCatalog,
  list: listLlmProviders,
  save: async (input) => {
    const saved = await saveLlmProvider(input);
    invalidateSessions(saved.id);
    return saved;
  },
  remove: (id) => {
    deleteLlmProvider(id);
    invalidateSessions(id);
  },
  setEnabled: ({ id, enabled }) => {
    setLlmProviderEnabled(id, enabled);
    invalidateSessions(id);
  },
  verify: verifyLlm,
  verifyModel: verifyLlmModel,
});

const capabilities = implement(capabilitiesContract, {
  listSkills,
  setSkillEnabled: ({ id, enabled }) => changingCatalog(() => setSkillEnabled(id, enabled)),
  readSkill,
  revealSkill,
  uploadSkillToRemote: ({ id, remotePath, overwrite }) =>
    changingCatalog(async () => {
      const found = await findSkill(id);
      const skillName = z
        .string()
        .trim()
        .min(1)
        .max(100)
        .refine((value) => !/[/\\]/.test(value) && value !== '.' && value !== '..')
        .parse(found.name);
      const project = remoteProjectOf(remotePath, true);
      if (!project) throw new Error('目标不是远端项目路径');
      return uploadSkillToRemote({
        target: targetOf(remoteById(project.remoteId)),
        skillDir: dirname(found.path),
        name: skillName,
        remoteDir: project.path,
        overwrite,
      });
    }),
  listMcpServers,
  addMcpServer: (config) => changingCatalog(() => addMcpServer(mcpServerInputSchema.parse(config))),
  updateMcpServer: ({ id, patch }) =>
    changingCatalog(() => updateMcpServer(id, mcpServerPatchSchema.parse(patch))),
  removeMcpServer: (id) => changingCatalog(() => removeMcpServer(id)),
  refreshMcpServer: (id) => changingCatalog(() => refreshMcpServer(id)),
  signInMcpServer: (id) =>
    changingCatalog(() => signInMcpServer(id, (url) => shell.openExternal(url))),
  cancelMcpSignIn,
  signOutMcpServer: (id) => changingCatalog(() => signOutMcpServer(id)),
  listBuiltinCapabilities,
  setBuiltinCapability: ({ name, enabled }) =>
    changingWebSearch(() => setBuiltinCapabilities([name], enabled)),
  setBuiltinDomain: ({ domain, enabled }) =>
    changingWebSearch(() => setBuiltinCapabilities(domainTools(domain), enabled)),
  hasDocumentToken,
  saveDocumentToken: (token) =>
    invalidating(async () => {
      await saveDocumentToken(token);
      return setBuiltinCapabilities(['read_document'], true);
    }),
  removeDocumentToken: () =>
    invalidating(() => {
      removeDocumentToken();
      return setBuiltinCapabilities(['read_document'], false);
    }),
  subagentLimit: readSubagentLimit,
  setSubagentLimit,
  listWebSearchEntries,
  listWebSearchOptions,
  saveWebSearchEntry: (entry) =>
    changingWebSearch(() => saveWebSearchEntry(webSearchEntryInputSchema.parse(entry))),
  removeWebSearchEntry: (id) => changingWebSearch(() => removeWebSearchEntry(id)),
  selectWebSearchEntry: (id) => changingWebSearch(() => selectWebSearchEntry(id)),
  listWebSearchKeySources,
  readWebSearchKey,
});

function onConfigFileChanged(name: ConfigFileName) {
  if (name === 'mcp.json') invalidateEmptySessions();
  else invalidateSessions();
  try {
    if (name === 'mcp.json') emit(capabilitiesContract, 'listMcpServers', listMcpServers());
    else {
      emit(llmContract, 'list', listLlmProviders());
      emit(capabilitiesContract, 'listWebSearchEntries', listWebSearchEntries());
      emit(capabilitiesContract, 'webSearchChanged', undefined);
    }
  } catch (error) {
    // 文件写坏时界面保留旧列表，下一次读取或保存会说明原因。
    if (!(error instanceof ConfigFileError)) throw error;
  }
}

export function registerAgentIpc(): Contract[] {
  void preloadPi();
  watchConfigFiles(onConfigFileChanged);
  // 调用过协议的窗口才收得到会话事件。
  for (const channel of channelsOf(agentContract)) {
    const name = channel.slice(agentContract.namespace.length + 1);
    ipcMain.handle(channel, async (event, input: unknown) => {
      checkWorkspaceSender(event);
      hostPorts().broadcaster.subscribe(event.sender);
      await preloadPi();
      return agentProtocol.call(name, input);
    });
  }
  for (const ipc of [llm, capabilities])
    for (const name of Object.keys(ipc.contract.procedures))
      ipcMain.handle(`${ipc.contract.namespace}:${name}`, (event, input: unknown) => {
        checkWorkspaceSender(event);
        return ipc.call(name, input);
      });
  return [agentContract, llm.contract, capabilities.contract];
}
