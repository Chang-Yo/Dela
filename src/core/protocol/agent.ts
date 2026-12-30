// Agent 协议：桌面界面与移动端共用的唯一对外契约，只做向后兼容的新增。
// 默认单用户：任一端都可以取消或撤回，事件推给所有端，重连时重取快照即可。
import { z } from 'zod';
import { CHAT_IMAGE_MAX } from './chat-input';
import { defineContract } from './contract';

/** 不兼容的改动才升主版本；握手时主版本不同就拒绝连接。 */
export const AGENT_PROTOCOL_VERSION = 1;

const uuid = z.string().uuid();
/** 模型服务的 id 是 ~/.dela/config.json 里的键：Dela 取厂商名或域名，用户和 magpie 等工具可以手写。 */
export const providerIdSchema = z.string().regex(/^[\w.-]{1,64}$/);
const sessionId = uuid;
const projectId = uuid.nullable();

export const browserReadSchema = z.strictObject({
  tab: uuid.optional(),
  element: uuid.optional(),
  viewport: z.boolean().optional(),
  offset: z.int().nonnegative().optional(),
});
export type BrowserReadInput = z.infer<typeof browserReadSchema>;

const browserTabInfo = z.object({
  tab: uuid,
  visible: z.boolean(),
  lastShownAt: z.iso.datetime().optional(),
  title: z.string(),
  url: z.string(),
  loading: z.boolean(),
});

export const browserTextSchema = z.object({
  text: z.string().max(12000),
  nextOffset: z.int().positive().optional(),
  scrollY: z.number(),
});

export const browserReadResultSchema = z.union([
  z.object({ tabs: z.array(browserTabInfo) }),
  browserTabInfo.extend({
    ...browserTextSchema.shape,
    element: uuid.optional(),
    viewport: z.boolean(),
    readAt: z.iso.datetime(),
  }),
]);
export type BrowserReadResult = z.infer<typeof browserReadResultSchema>;

export const webSearchSourcesSchema = z.object({
  query: z.string(),
  results: z.array(z.object({ url: z.string(), title: z.string() })),
});

export const chatCommentSchema = z.object({
  quote: z.string().trim().min(1).max(20000),
  comment: z.string().max(20000),
  // 对话划词与旧评注不带网页来源。标签和元素的编号只用于定位，不按网址猜测。
  source: z
    .object({
      type: z.enum(['web-element', 'web-page']),
      url: z.url({ protocol: /^https?$/ }).max(2048),
      title: z.string().max(300),
      capturedAt: z.iso.datetime(),
      tab: uuid,
      element: uuid.optional(),
    })
    .optional(),
});

export const chatImageSchema = z.object({ id: uuid, name: z.string() });
export type ChatImage = z.infer<typeof chatImageSchema>;

const messageMaterials = z
  .array(
    z.object({
      label: z.string(),
      title: z.string(),
      description: z.string().optional(),
      reference: z.string().optional(),
    }),
  )
  .optional();

const chatCapabilitySchema = z.object({
  kind: z.enum(['skill', 'mcp']),
  name: z.string().min(1),
});
export type ChatCapability = z.infer<typeof chatCapabilitySchema>;
const capabilities = z.array(chatCapabilitySchema).optional();
const sources = z.array(z.object({ key: z.string(), title: z.string() })).optional();
const sessions = z.array(z.object({ id: z.string(), title: z.string() })).optional();

/** 能力只传名称，技能路径由当前会话解析。 */
export const chatAskInputSchema = z.object({
  text: z.string().max(20000),
  materials: messageMaterials,
  images: z.array(chatImageSchema).max(CHAT_IMAGE_MAX).optional(),
  attachments: z.array(uuid).max(5),
  context: z.array(z.string().max(32_767)),
  contextTitles: z.array(z.string()).optional(),
  sessions: z.array(z.object({ id: uuid, title: z.string().max(500) })).optional(),
  capabilities,
  comments: z.array(chatCommentSchema),
  replaceLastUser: z.boolean().optional(),
});

export const chatMediaViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  size: z.number(),
  kind: z.enum(['image', 'attachment']),
  previewUrl: z.string().nullable(),
});

export const chatQueuedDraftSchema = z.object({
  text: z.string(),
  sources,
  sessions,
  capabilities,
  comments: z.array(chatCommentSchema),
  images: z.array(chatImageSchema).optional(),
  attachments: z.array(chatMediaViewSchema),
});

export const chatCommandViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  prompt: z.string(),
});

export const agentToolOutputSchema = z.object({
  text: z.string(),
  details: z.unknown().optional(),
  isError: z.boolean().optional(),
  image: z.object({ mimeType: z.string(), data: z.string() }).optional(),
});

export const agentToolResultSchema = z.object({
  id: z.string(),
  name: z.string(),
  input: z.unknown(),
  output: agentToolOutputSchema.optional(),
  startedAt: z.number().optional(),
  finishedAt: z.number().optional(),
});

export const taskStatusSchema = z.enum(['running', 'completed', 'failed', 'stopped']);

export const taskNoticeDetailsSchema = z.object({
  taskId: z.string(),
  kind: z.enum(['bash', 'subagent']),
  label: z.string(),
  status: taskStatusSchema.exclude(['running']),
  exitCode: z.number().optional(),
  durationMs: z.number(),
  noticeId: z.string(),
  turnId: z.string().optional(),
});

export const backgroundTaskViewSchema = z.object({
  id: z.string(),
  kind: z.enum(['bash', 'subagent']),
  label: z.string(),
  startedAt: z.number(),
});

export const SESSION_TITLE_LIMIT = 60;
export const SESSION_LIST_LIMIT = 100;

export const chatSessionSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  updatedAt: z.string(),
  createdAt: z.string(),
  pinned: z.boolean().optional(),
  projectId: z.string().nullable().optional(),
});

/** tokens 为 null 表示暂不可知；inputTokens 与 cachedTokens 只在提供商上报缓存时出现。 */
export const contextUsageViewSchema = z.object({
  tokens: z.number().nullable(),
  contextWindow: z.number(),
  percent: z.number().nullable(),
  estimated: z.boolean().optional(),
  inputTokens: z.number().optional(),
  cachedTokens: z.number().optional(),
});

export const chatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  materials: messageMaterials,
  sources,
  sessions,
  capabilities,
  images: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  attachments: z.array(z.object({ name: z.string(), path: z.string().optional() })).optional(),
  comments: z.array(chatCommentSchema).optional(),
  toolResults: z.array(agentToolResultSchema).optional(),
  parts: z
    .array(
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('text'), text: z.string() }),
        z.object({
          type: z.literal('reasoning'),
          text: z.string(),
          startedAt: z.number().optional(),
          finishedAt: z.number().optional(),
        }),
        z.object({ type: z.literal('tools'), results: z.array(agentToolResultSchema) }),
      ]),
    )
    .optional(),
  startedAt: z.number().optional(),
  turnId: z.string().optional(),
  entryId: z.string().optional(),
  finishedAt: z.number().optional(),
  interrupted: z.boolean().optional(),
  stopped: z.boolean().optional(),
  compacted: z.boolean().optional(),
  extension: z.object({ customType: z.string() }).optional(),
  task: taskNoticeDetailsSchema.optional(),
});

export const workspaceChatSchema = z.object({
  sessionId: z.string().nullable(),
  projectId: z.string().nullable(),
  cwd: z.string().nullable(),
  running: z.boolean().optional(),
  activeTool: z.string().optional(),
  compacting: z.boolean().optional(),
  queued: z.array(z.string()).optional(),
  tasks: z.array(backgroundTaskViewSchema).optional(),
  subagents: z.array(z.object({ id: uuid, title: z.string() })).optional(),
  subagent: z.object({ parentId: z.string(), description: z.string() }).optional(),
  sidechat: z.object({ parentId: uuid, title: z.string() }).optional(),
  configured: z.boolean(),
  providerId: z.string().nullable(),
  providerName: z.string().nullable(),
  model: z.string(),
  modelUnavailable: z.boolean(),
  effortLevels: z.array(z.string()),
  effort: z.string().nullable(),
  contextUsage: contextUsageViewSchema.nullable().optional(),
  messages: z.array(chatMessageSchema),
});

export const runStatusSchema = z.enum([
  'pending',
  'running',
  'waiting_input',
  'completed',
  'failed',
  'stopped',
  'interrupted',
]);

export const runEventSchema = z.object({
  sessionId: z.string(),
  runId: z.string(),
  status: runStatusSchema,
  activeTool: z.string().optional(),
  changesError: z.string().optional(),
});

/** 流式事件只带正在生成的末条消息，整条覆盖，不是文本增量。 */
export const chatStreamEventSchema = z.object({
  sessionId: z.string(),
  message: chatMessageSchema,
  activeTool: z.string().optional(),
  contextUsage: contextUsageViewSchema.nullable().optional(),
});

export const chatQueueEventSchema = z.object({
  sessionId: z.string(),
  queued: z.array(z.string()),
});

export const sidechatViewSchema = z.object({
  parentId: z.string(),
  running: z.boolean(),
  activeTool: z.string().optional(),
  messages: z.array(chatMessageSchema),
});

export const fileChangeSummarySchema = z.object({
  path: z.string(),
  oldPath: z.string().optional(),
  status: z.enum(['added', 'modified', 'deleted', 'renamed']),
  beforeBytes: z.number().nullable(),
  afterBytes: z.number().nullable(),
  textDiff: z.boolean(),
  stat: z.object({ added: z.number(), deleted: z.number() }).nullable().optional(),
});

export const fileChangeDetailSchema = fileChangeSummarySchema.extend({
  before: z.string().nullable(),
  after: z.string().nullable(),
  patch: z.string().nullable(),
  note: z.string().nullable(),
});

export const turnChangesSchema = z.object({
  turnId: z.string(),
  cwd: z.string(),
  startedAt: z.string(),
  finishedAt: z.string(),
  runStatus: z.enum(['completed', 'failed', 'stopped']),
  state: z.enum(['complete', 'partial', 'unavailable']),
  warnings: z.array(z.string()),
  files: z.array(fileChangeSummarySchema),
});

export const modelProviderViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  models: z.array(z.string()),
});

export type ChatComment = z.infer<typeof chatCommentSchema>;
export type ChatAskInput = z.infer<typeof chatAskInputSchema>;
export type ChatMediaView = z.infer<typeof chatMediaViewSchema>;
export type ChatQueuedDraft = z.infer<typeof chatQueuedDraftSchema>;
export type ChatCommandView = z.infer<typeof chatCommandViewSchema>;
export type FileChangeSummary = z.infer<typeof fileChangeSummarySchema>;
export type FileChangeDetail = z.infer<typeof fileChangeDetailSchema>;
export type TurnChanges = z.infer<typeof turnChangesSchema>;
export type AgentToolOutput = z.infer<typeof agentToolOutputSchema>;
export type AgentToolResult = z.infer<typeof agentToolResultSchema>;
export type TaskStatus = z.infer<typeof taskStatusSchema>;
export type TaskNoticeDetails = z.infer<typeof taskNoticeDetailsSchema>;
export type BackgroundTaskView = z.infer<typeof backgroundTaskViewSchema>;
export type ChatSessionSummary = z.infer<typeof chatSessionSummarySchema>;
export type ContextUsageView = z.infer<typeof contextUsageViewSchema>;
export type WorkspaceChat = z.infer<typeof workspaceChatSchema>;
export type RunStatus = z.infer<typeof runStatusSchema>;
export type RunEvent = z.infer<typeof runEventSchema>;
export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>;
export type ChatQueueEvent = z.infer<typeof chatQueueEventSchema>;
export type SidechatView = z.infer<typeof sidechatViewSchema>;

export interface SubagentDetails {
  taskId: string;
  status: TaskStatus;
  reply?: string | null;
  background?: true;
}

export interface BackgroundBashDetails {
  taskId: string;
  background: true;
}

/** Dela 自己实现的会话命令（对应 Pi 终端界面的同名命令）：输入以它们开头时不发给模型，
 * 优先级 Dela 命令 > 扩展命令 > 提示模板 > 普通消息。 */
export const SESSION_COMMANDS = [
  { name: 'compact', description: '压缩上下文', argumentHint: '[压缩时的说明]' },
  { name: 'reload', description: '重新加载 Skills、扩展与 AGENTS.md' },
  { name: 'name', description: '重命名对话', argumentHint: '<标题>' },
  { name: 'new', description: '新对话' },
  {
    name: 'btw',
    description: '旁问：带着当前对话顺便问一句，不进入主对话',
    argumentHint: '[问题]',
  },
] as const;

export type SessionCommandName = (typeof SESSION_COMMANDS)[number]['name'];

export type MainSessionCommand = Exclude<SessionCommandName, 'new' | 'btw'>;

export function parseSessionCommand(
  text: string,
): { name: SessionCommandName; args: string } | null {
  const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  const name = SESSION_COMMANDS.find((command) => command.name === match?.[1])?.name;
  return name ? { name, args: match?.[2]?.trim() ?? '' } : null;
}

const filePath = z.string().min(1).max(32_767);
const empty = z.object({});
const sidechatTarget = z.object({ parentId: uuid });

export const agentEvents = {
  'session-update': z.object({ sessionId: z.string(), chat: workspaceChatSchema }),
  'session-title-changed': z.object({ projectId }),
  'session-stream': chatStreamEventSchema,
  'run-event': runEventSchema,
  queue: chatQueueEventSchema,
  'sidechat-update': sidechatViewSchema,
  'sidechat-stream': chatStreamEventSchema,
  'sidechat-closed': z.object({ parentId: z.string() }),
};

export const agentContract = defineContract(
  'agent',
  {
    handshake: {
      input: z.object({ protocolVersion: z.number().int() }),
      output: z.object({ protocolVersion: z.number().int() }),
    },
    'list-sessions': {
      input: z.object({ projectId, query: z.string().max(200).default('') }),
      output: z.array(chatSessionSummarySchema),
    },
    'create-session': {
      input: z.object({ projectId, fresh: z.boolean().optional() }),
      output: workspaceChatSchema,
    },
    'open-session': { input: z.object({ sessionId }), output: workspaceChatSchema },
    ask: {
      input: chatAskInputSchema.extend({ sessionId }),
      output: workspaceChatSchema,
    },
    'cancel-run': { input: z.object({ sessionId }), output: chatQueuedDraftSchema.nullable() },
    'withdraw-queued': { input: z.object({ sessionId }), output: chatQueuedDraftSchema.nullable() },
    'stop-task': { input: z.object({ sessionId, taskId: uuid }), output: z.void() },
    fork: {
      input: z.object({ sessionId, entryId: z.string().min(1).max(64) }),
      output: workspaceChatSchema,
    },
    'list-models': { input: empty, output: z.array(modelProviderViewSchema) },
    'set-model': {
      input: z.object({
        sessionId,
        providerId: providerIdSchema,
        model: z.string().min(1).max(200),
      }),
      output: workspaceChatSchema,
    },
    'set-effort': {
      input: z.object({ sessionId, level: z.string().min(1).max(16) }),
      output: workspaceChatSchema,
    },
    'list-commands': { input: empty, output: z.array(chatCommandViewSchema) },
    'run-command': {
      input: z.object({
        sessionId,
        name: z.enum(['compact', 'reload', 'name']),
        args: z.string().max(2000),
      }),
      output: workspaceChatSchema,
    },
    'list-sidechats': {
      input: sidechatTarget,
      output: z.array(z.object({ id: uuid, title: z.string() })),
    },
    'create-sidechat': { input: sidechatTarget, output: workspaceChatSchema },
    'open-sidechat': { input: sidechatTarget, output: sidechatViewSchema },
    'ask-sidechat': {
      input: chatAskInputSchema.omit({ replaceLastUser: true }).extend({ parentId: uuid }),
      output: sidechatViewSchema,
    },
    'cancel-sidechat': { input: sidechatTarget, output: z.void() },
    'close-sidechat': { input: sidechatTarget, output: z.void() },
    'keep-sidechat': { input: sidechatTarget, output: workspaceChatSchema },
    'stage-media': {
      input: z.object({
        name: z.string().min(1).max(255),
        bytes: z.union([z.instanceof(ArrayBuffer), z.instanceof(Uint8Array)]),
      }),
      output: chatMediaViewSchema,
    },
    'read-media-preview': { input: z.object({ id: uuid }), output: z.string().nullable() },
    'release-media': { input: z.object({ ids: z.array(uuid).max(24) }), output: z.void() },
    'list-turn-changes': { input: z.object({ sessionId }), output: z.array(turnChangesSchema) },
    'read-turn-changes': {
      input: z.object({ sessionId, turnId: uuid, includeStats: z.boolean().optional() }),
      output: turnChangesSchema.nullable(),
    },
    'read-turn-file-change': {
      input: z.object({ sessionId, turnId: uuid, path: filePath }),
      output: fileChangeDetailSchema,
    },
  },
  agentEvents,
);
