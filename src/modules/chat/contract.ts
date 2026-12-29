// 桌面私有的会话操作：Agent 交互本身走 core/protocol 的 agentContract，这里只放文件、归档等桌面便利。
import { z } from 'zod';
import type {
  ChatCommandView,
  ChatMediaView,
  ChatSessionSummary,
  FileChangeDetail,
} from '../../core/protocol/agent';
import type { UncommittedChanges } from '../../core/protocol/changes';
import { defineContract } from '../../core/protocol/contract';
import { maxTabsPerGroup } from '../workspace/contract';

const selectionContextSchema = z
  .object({
    quote: z.string().max(2000),
    before: z.string().max(1000),
    after: z.string().max(1000),
    truncated: z.boolean(),
  })
  .refine((value) => value.quote.length + value.before.length + value.after.length <= 2000);
export type SelectionContext = z.infer<typeof selectionContextSchema>;
export function selectionContext(before: string, quote: string, after: string): SelectionContext {
  const selected = quote.slice(0, 2000);
  const remaining = 2000 - selected.length;
  const left = Math.min(1000, before.length, Math.floor(remaining / 2));
  const right = Math.min(1000, after.length, remaining - left);
  const expandedLeft = Math.min(1000, before.length, remaining - right);
  return {
    quote: selected,
    before: expandedLeft ? before.slice(-expandedLeft) : '',
    after: after.slice(0, right),
    truncated: quote.length > selected.length,
  };
}

const sessionId = z.uuid();
/** 相对路径按会话工作目录解析。工作台可接收远端文件标识，系统程序只接收本机路径。 */
const sessionFile = z.object({ sessionId, path: z.string().min(1).max(32_767) });

export const chatContract = defineContract(
  'chat',
  {
    tabInfo: {
      input: z.array(sessionId).max(maxTabsPerGroup),
      output: z.record(sessionId, z.object({ title: z.string(), subagent: z.boolean() })),
    },
    archived: { input: z.undefined(), output: z.custom<ChatSessionSummary[]>() },
    referenceSessions: { input: sessionId, output: z.custom<ChatSessionSummary[]>() },
    sessionSkills: {
      input: sessionId,
      output: z.array(z.object({ name: z.string(), description: z.string() })),
    },
    update: {
      input: z.object({
        id: sessionId,
        patch: z
          .object({ archived: z.boolean().optional(), pinned: z.boolean().optional() })
          .strict(),
      }),
      output: z.void(),
    },
    /** projectId 为 null 时归档通用会话；返回被归档的会话 id。 */
    archiveProject: { input: z.uuid().nullable(), output: z.custom<string[]>() },
    export: { input: sessionId, output: z.custom<{ saved: boolean }>() },
    /** 永久删除已归档的主会话，返回一同删除的会话编号，供桌面清理草稿。 */
    remove: { input: sessionId, output: z.array(sessionId) },
    readOriginalImageBase64: { input: z.uuid(), output: z.string() },
    attachFile: { input: z.string().min(1).max(32_767), output: z.custom<ChatMediaView>() },
    pickMedia: { input: z.undefined(), output: z.custom<ChatMediaView[]>() },
    /** 由主进程按命令 schema 校验，并拒绝与会话命令同名。 */
    saveCommand: {
      input: z.custom<{ id?: string; name: string; prompt: string }>(),
      output: z.custom<ChatCommandView>(),
    },
    deleteCommand: { input: z.uuid(), output: z.void() },
    /** 本机绝对路径，应用内预览标签以它作标签键。 */
    locateFile: { input: sessionFile, output: z.string() },
    openInVsCode: { input: sessionFile, output: z.void() },
    revealFile: { input: sessionFile, output: z.void() },
    openFile: { input: sessionFile, output: z.void() },
    readUncommittedChanges: { input: sessionId, output: z.custom<UncommittedChanges>() },
    readUncommittedFileChange: {
      input: sessionFile.extend({ oldPath: z.string().min(1).max(32_767).optional() }),
      output: z.custom<FileChangeDetail>(),
    },
    /** 轻探测：一次 git 调用，不扫描文件。 */
    uncommittedAvailability: {
      input: sessionId,
      output: z.custom<Pick<UncommittedChanges, 'available' | 'reason'>>(),
    },
    explainSelection: {
      input: z.object({
        requestId: z.uuid(),
        title: z.string().max(300),
        context: selectionContextSchema,
        entryId: z.string().min(1).max(32767).optional(),
      }),
      output: z.object({ text: z.string(), stopped: z.boolean() }),
    },
    cancelExplanation: { input: z.uuid(), output: z.void() },
  },
  { selectionExplanation: z.custom<{ requestId: string; text: string }>() },
);

declare module '../../app/module' {
  interface NavTargets {
    /** 省略 sessionId 表示新建；落在首页还是工作台由外壳按当前视图决定。 */
    chat: { projectId: string | null; sessionId?: string };
    sidechat: { projectId: string | null; parentId: string; sessionId: string };
  }
}
