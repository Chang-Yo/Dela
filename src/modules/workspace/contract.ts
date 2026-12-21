import type { DocumentContent } from '@dela/platform/protocol/workbench';
import type { RemotePortsState } from '../remotes/contract';
import { parseRemoteNodeId } from '../remotes/contract';
import { workbenchLayoutSchema, type WorkbenchLayout } from './layout';
import { z } from 'zod';
import { defineContract } from '@dela/platform/contract';
import { TEXT_FILE_MAX_BYTES, TEXT_FILE_MAX_MB } from '@dela/platform/protocol/files';

export * from './layout';
export * from './note-files';
export { parseRemoteNodeId } from '../remotes/contract';

export const workspaceEntryIdSchema = z
  .string()
  .min(1)
  .max(32_767)
  .refine(
    (value) =>
      z.uuid().safeParse(value).success ||
      parseRemoteNodeId(value) !== null ||
      /^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+|\/)/i.test(value),
    { message: '请选择工作区文件路径或有效的条目' },
  );

export interface WorkspaceEntryUpdate {
  id: string;
  fromPath?: string;
  toPath?: string;
}

export { relocateWorkspacePath } from '@dela/platform/protocol/files';

export interface WorkspaceEntry {
  gitIgnored?: boolean;
  id: string;
  parentId: string | null;
  name: string;
  /** file 是磁盘上的任意文件，格式在打开时按内容判定（@dela/platform/protocol/files）。 */
  kind: 'folder' | 'project' | 'file';
  path?: string;
  /** 远程项目及其子条目标记：path 是远端 POSIX 绝对路径，本地磁盘上没有对应文件。 */
  remoteId?: string | null;
  updatedAt: string;
}

export const hiddenWorkspaceNames = new Set(['.git', '.svn', '.hg', '.DS_Store', 'Thumbs.db']);

export interface WorkspaceState {
  entries: WorkspaceEntry[];
  directory: string;
}

export interface WorkspaceCreateInput {
  parentId: string | null;
  name: string;
  kind: 'folder' | 'project' | 'file';
  text?: string;
}

const entryId = workspaceEntryIdSchema;
const remotePath = z.string().min(1).max(4096);
const documentId = entryId.refine((value) => {
  const remote = parseRemoteNodeId(value);
  return !remote || remotePath.safeParse(remote.path).success;
});
const projectId = workspaceEntryIdSchema;
const localPaths = z.array(z.string().min(1).max(32_767)).max(100);
const importSelection = z.enum(['file', 'folder']);
const port = z.number().int().min(1).max(65535);
const entries = z.custom<WorkspaceEntry[]>();
const document = z.custom<DocumentContent>();
const momentTarget = z.object({
  projectId: z.uuid().optional(),
  entryId: z.string().min(1).max(32767).optional(),
});
export type MomentTarget = z.infer<typeof momentTarget>;
export interface MomentFile {
  id: string;
  name: string;
}

// 试点只显示当前任务与最近的会话，返回的正文不写入本地历史。
const remoteAgent = z.object({
  projectId: z.uuid(),
  action: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('connect') }),
    z.object({ kind: z.literal('open'), sessionId: z.uuid() }),
    z.object({ kind: z.literal('start'), text: z.string().trim().min(1).max(20000) }),
    z.object({ kind: z.literal('stop'), sessionId: z.uuid() }),
  ]),
});
export type RemoteAgentRequest = z.infer<typeof remoteAgent>;
const remoteAgentState = z.object({
  configured: z.boolean(),
  reused: z.boolean(),
  config: z.string(),
  sessions: z.array(z.object({ id: z.uuid(), title: z.string() })),
  current: z.object({ id: z.uuid(), running: z.boolean(), reply: z.string() }).nullable(),
});
export type RemoteAgentState = z.infer<typeof remoteAgentState>;

export const workspaceContract = defineContract(
  'workspace',
  {
    moments: {
      input: momentTarget,
      output: z.custom<{ projectId: string | null; notes: MomentFile[]; reason: string | null }>(),
    },
    createMoment: { input: z.uuid(), output: z.custom<MomentFile>() },
    state: { input: z.undefined(), output: z.custom<WorkspaceState>() },
    /** 新的搜索会中止同一根目录上进行中的搜索；空查询返回空数组。 */
    searchLocal: {
      input: z.object({ rootId: entryId.nullable(), query: z.string().max(200) }),
      output: entries,
    },
    localReferenceFiles: { input: entryId, output: entries },
    localAncestors: { input: entryId, output: entries },
    create: { input: z.custom<WorkspaceCreateInput>(), output: z.custom<WorkspaceEntry>() },
    inspectEntry: { input: entryId, output: z.custom<WorkspaceEntry>() },
    resolveDocumentLink: {
      input: z.object({ id: entryId, href: z.string().min(1).max(32_767) }),
      output: entryId,
    },
    listDirectory: { input: entryId.nullable(), output: entries },
    update: {
      input: z.object({
        id: entryId,
        patch: z.custom<{ name?: string; parentId?: string | null; kind?: 'folder' | 'project' }>(),
      }),
      output: z.custom<WorkspaceEntryUpdate>(),
    },
    remove: { input: entryId, output: z.void() },
    read: { input: documentId, output: document },
    /** 原地覆写文本文件；revision 与磁盘不一致时拒绝。 */
    saveNote: {
      input: z.object({
        id: documentId,
        text: z.string().max(TEXT_FILE_MAX_BYTES, `文件超过 ${TEXT_FILE_MAX_MB} MB，无法保存`),
        revision: z.string().length(64),
      }),
      output: z.string(),
    },
    saveNoteImage: {
      input: z.object({
        id: documentId,
        name: z
          .string()
          .min(1)
          .max(200)
          .refine((value) => !value.includes('/') && !value.includes('\\')),
        bytes: z.instanceof(Uint8Array).refine((value) => value.byteLength > 0),
      }),
      output: z.string(),
    },
    openProjectDirectory: {
      input: z.object({ id: projectId, target: z.enum(['vscode', 'explorer']) }),
      output: z.void(),
    },
    /** 本地项目的当前 Git 分支；非仓库、git 缺失与远端项目都返回 null。 */
    projectBranch: { input: projectId, output: z.custom<string | null>() },
    projectBranches: { input: projectId, output: z.custom<string[]>() },
    /** 分支名会直接作为 git 的参数：不允许以 - 开头，避免被当成选项。 */
    switchProjectBranch: {
      input: z.object({
        id: projectId,
        branch: z
          .string()
          .min(1)
          .max(255)
          .refine((value) => !value.startsWith('-')),
      }),
      output: z.void(),
    },
    importFiles: {
      input: z.object({ parentId: entryId.nullable(), kind: importSelection }),
      output: z.void(),
    },
    copyEntry: { input: z.object({ id: entryId, parentId: entryId.nullable() }), output: z.void() },
    importDroppedFiles: {
      input: z.object({ parentId: entryId.nullable(), paths: localPaths.min(1) }),
      output: z.void(),
    },
    importProjectFolder: { input: z.undefined(), output: z.custom<WorkspaceEntry | null>() },
    importRemoteProject: {
      input: z.object({ remoteId: z.string(), path: z.string(), name: z.string().optional() }),
      output: z.custom<WorkspaceEntry>(),
    },
    /** 弹保存对话框下载到本地，取消返回 null。 */
    downloadRemoteFile: {
      input: z.object({ projectId, path: remotePath }),
      output: z.custom<string | null>(),
    },
    openRemoteFile: { input: z.object({ projectId, path: remotePath }), output: z.void() },
    remoteAgent: { input: remoteAgent, output: remoteAgentState },
    remotePorts: { input: projectId, output: z.custom<RemotePortsState>() },
    openRemotePort: {
      input: z.object({ projectId, port }),
      output: z.custom<{ localPort: number }>(),
    },
    closeRemotePort: { input: z.object({ projectId, port }), output: z.void() },
    /** 报上当前展开的远端目录做监视（空数组即取消），回报真正监视的目录数。 */
    watchRemoteDirectories: {
      input: z.object({ projectId, paths: z.array(remotePath).max(4096) }),
      output: z.custom<{ watching: number }>(),
    },
    /** 远程项目的 @ 候选：key 为远端绝对路径，title 为相对项目目录的路径。 */
    remoteReferences: {
      input: z.object({ projectId, query: z.string().max(200) }),
      output: z.custom<{ key: string; title: string }[]>(),
    },
    searchRemote: {
      input: z.object({ projectId, query: z.string().max(200) }),
      output: z.object({ files: z.array(z.string()), truncated: z.boolean() }),
    },
    openLocal: { input: entryId, output: z.void() },
    openFile: { input: entryId, output: z.void() },
    chooseDirectory: { input: z.undefined(), output: z.string() },
    /** 工作台布局按项目保存（null 为首页）；损坏的数据按未保存处理。 */
    layout: { input: z.uuid().nullable(), output: z.custom<WorkbenchLayout | null>() },
    saveLayout: {
      input: z.object({ projectId: z.uuid().nullable(), layout: workbenchLayoutSchema }),
      output: z.void(),
    },
  },
  {
    openFiles: z.array(entryId),
    changed: z.custom<string[]>(),
    /** 远端某个目录可能变了（工具写过文件、跑过 bash 或远端监视报告）。 */
    remoteChange: z.string(),
  },
);

declare module '../../app/module' {
  interface NavTargets {
    projects: { entryId: string };
    sources: { sourceId: string };
  }
}
