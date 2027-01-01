import { isAbsolute, join, posix, relative, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { toolFilePath } from './session-path';
import {
  BASH_OUTPUT_LIMIT,
  BASH_OUTPUT_TOTAL_LIMIT,
  bashOutputPreview,
  registerProgramTools,
  searchSources,
  type ProgramDetails,
} from './program-tools';
import { createLogger } from '../observability';
import {
  runPostToolUseHooks,
  runPreToolUseHooks,
  type AgentHook,
  type HookFileOps,
  type HookSessionKind,
} from './hooks';
import { pickUsage, wrapStreamFunction } from './observe';
import type {
  AgentSession,
  BashOperations,
  ResourceLoader,
  Skill,
  FileEntry,
  SessionManager,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { Api, Model, UserMessage } from '@earendil-works/pi-ai';
import { diffStatOf } from '../protocol/diff';
import type { LlmCatalogProvider } from '../protocol/llm';
import type { StoredLlmProvider } from './llm-config';
import {
  llmModelSettings,
  LLM_DEFAULT_CONTEXT_WINDOW,
  LLM_DEFAULT_OUTPUT_TOKENS,
} from '../protocol/llm-models';
import { agentProcessEnv, hostPorts } from '../ports';
import { mcpExtension } from '../capabilities/mcp';
import type { HelperSession } from '../remote/helper';
import systemPrompt from './prompts/system.md?raw';
import compactionPrompt from './prompts/compaction.md?raw';
import summaryPrefix from './prompts/summary-prefix.md?raw';
import {
  cleanSessionHistory,
  cleanUserMessage,
  splitMeta,
  textOf,
  USER_META,
  type UserMessageMeta,
} from './session/message-meta';

const llmLog = createLogger('agent.llm');
const skillLog = createLogger('agent.skill');
const contextLog = createLogger('agent.context');

type Sdk = typeof import('@earendil-works/pi-coding-agent');

let sdk: Promise<Sdk> | undefined;
/** Pi 包是纯 ESM：主进程 CJS 产物只能动态 import。 */
export function loadPi(): Promise<Sdk> {
  sdk ??= import('@earendil-works/pi-coding-agent');
  return sdk;
}

export async function checkPiRuntime() {
  const pi = await loadPi();
  if (typeof pi.createAgentSession !== 'function') throw new Error('Pi runtime smoke check failed');
  const { CodemodeSandbox } = await import('@earendil-works/pi-codemode');
  const sandbox = new CodemodeSandbox();
  try {
    const result = await sandbox.execute('return 6 * 7');
    if (!result.ok || result.value !== 42)
      throw new Error(`Pi code execution failed: ${JSON.stringify(result)}`);
  } finally {
    await sandbox.close();
  }
}

/** Pi 会话与配置放应用数据下，搜索工具仍使用 Pi 自己的缓存目录。 */
export function piAgentDir(): string {
  return join(hostPorts().paths.userData(), 'pi');
}

function piSessionsDir(): string {
  return join(piAgentDir(), 'sessions');
}

/** 每个 Dela 提供商注册成独立的 Pi 提供商：鉴权按名字查，共用一个名字时各会话的地址与密钥会互相覆盖。 */
const piProviderName = (provider: StoredLlmProvider) => `dela-${provider.id}`;

export interface SessionModel {
  provider: StoredLlmProvider;
  model: string;
  effort: string | null;
}

function thinkingLevel(effort: string | undefined) {
  if (!effort || effort === 'none') return 'off' as const;
  const known = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
  return (known as readonly string[]).includes(effort)
    ? (effort as (typeof known)[number])
    : ('max' as const);
}

type Runtime = Awaited<ReturnType<Sdk['ModelRuntime']['create']>>;

// 需要云账号、订阅登录或 Pi 自家网关，只凭 API Key 接不进来。
const unofferedProviders = new Set(['amazon-bedrock', 'github-copilot', 'radius']);

function offeredProviders(runtime: Runtime) {
  return runtime.getProviders().flatMap((provider) => {
    const models = runtime.getModels(provider.id);
    const offered =
      !unofferedProviders.has(provider.id) &&
      provider.auth.apiKey !== undefined &&
      models.length > 0 &&
      models.every(({ baseUrl }) => baseUrl && !baseUrl.includes('{'));
    return offered ? [{ provider, models }] : [];
  });
}

function refreshCatalog(runtime: Runtime) {
  void hostPorts()
    .network.withAgentFetch(() => runtime.refresh({ allowNetwork: true }))
    .then(
      () => llmLog.debug('catalog.refreshed'),
      (error: unknown) => llmLog.warn('catalog.refresh_failed', { error }),
    );
}

export async function llmCatalog(): Promise<LlmCatalogProvider[]> {
  const runtime = await modelRuntime();
  refreshCatalog(runtime);
  const { getSupportedThinkingLevels } = await import('@earendil-works/pi-ai');
  return offeredProviders(runtime).map(({ provider, models }) => ({
    id: provider.id,
    name: provider.name,
    baseUrl: provider.baseUrl ?? models[0]!.baseUrl,
    models: models.map((model) => ({
      id: model.id,
      name: model.name,
      contextWindow: model.contextWindow,
      maxOutputTokens: model.maxTokens,
      vision: model.input.includes('image'),
      effortLevels: model.reasoning
        ? getSupportedThinkingLevels(model).map((level) => (level === 'off' ? 'none' : level))
        : [],
    })),
  }));
}

function builtinProviderConfig(runtime: Runtime, provider: StoredLlmProvider, piProvider: string) {
  return {
    name: provider.name,
    apiKey: provider.apiKey,
    models: provider.models.flatMap((id) => {
      const model = runtime.getModel(piProvider, id);
      if (!model) return [];
      const { contextWindow, maxOutputTokens } = llmModelSettings(provider, id);
      return [
        {
          ...model,
          contextWindow: contextWindow ?? model.contextWindow,
          maxTokens: maxOutputTokens ?? model.maxTokens,
        },
      ];
    }),
  };
}

function customProviderConfig(provider: StoredLlmProvider) {
  return {
    name: provider.name,
    baseUrl: provider.baseUrl.replace(/\/+$/, ''),
    api: 'openai-completions' as const,
    apiKey: provider.apiKey,
    models: provider.models.map((id) => {
      const model = llmModelSettings(provider, id);
      return {
        id,
        name: id,
        reasoning: model.effortLevels.length > 0,
        input: model.vision ? ['text' as const, 'image' as const] : ['text' as const],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: model.contextWindow ?? LLM_DEFAULT_CONTEXT_WINDOW,
        maxTokens: model.maxOutputTokens ?? LLM_DEFAULT_OUTPUT_TOKENS,
        // 开推理后 Pi 会把指令写成 OpenAI 专有的 developer 角色，多数兼容服务只认 system。
        compat: { supportsDeveloperRole: false },
      };
    }),
  };
}

/** 注册时 Pi 会重组提供商并刷新快照；配置没变就跳过。 */
const registeredConfigs = new Map<string, string>();

export async function resolveModel({ provider, model: modelId, effort }: SessionModel) {
  const runtime = await modelRuntime();
  const name = piProviderName(provider);
  const config = provider.piProvider
    ? builtinProviderConfig(runtime, provider, provider.piProvider)
    : customProviderConfig(provider);
  const serialized = JSON.stringify(config);
  if (registeredConfigs.get(name) !== serialized) {
    runtime.registerProvider(name, config);
    registeredConfigs.set(name, serialized);
  }
  const model = runtime.getModel(name, modelId);
  if (!model)
    throw new Error(
      provider.piProvider
        ? '模型已不在该厂商的目录中，请在设置中另选模型'
        : '模型不在当前提供商的模型列表中',
    );
  return {
    model,
    thinking: model.reasoning ? thinkingLevel(effort ?? undefined) : ('off' as const),
  };
}

let runtimePromise: Promise<Runtime> | undefined;
async function modelRuntime() {
  const pi = await loadPi();
  runtimePromise ??= pi.ModelRuntime.create({
    authPath: join(piAgentDir(), 'auth.json'),
    modelsPath: join(piAgentDir(), 'models.json'),
    // 不等网络：先用随包目录与上次缓存，pi.dev 的更新在后台拉取（4 小时一次）。
    allowModelNetwork: true,
    refreshOnCreate: false,
  }).then(async (runtime) => {
    await runtime.refresh({ allowNetwork: false });
    refreshCatalog(runtime);
    return runtime;
  });
  return runtimePromise;
}

export async function completeText(
  selection: SessionModel,
  input: {
    systemPrompt: string;
    prompt: string;
    signal: AbortSignal;
    onText: (text: string) => void;
  },
) {
  const startedAt = Date.now();
  const { model, thinking } = await resolveModel(selection);
  const runtime = await modelRuntime();
  input.signal.throwIfAborted();
  llmLog.debug('complete.start', { data: { provider: selection.provider.id, model: model.id } });
  const stream = runtime.streamSimple(
    model,
    {
      systemPrompt: input.systemPrompt,
      messages: [{ role: 'user', content: input.prompt, timestamp: Date.now() }],
    },
    {
      fetch: hostPorts().network.fetch,
      signal: input.signal,
      reasoning: thinking === 'off' ? undefined : thinking,
    },
  );
  let text = '';
  for await (const event of stream) {
    if (event.type === 'text_delta') {
      text += event.delta;
      input.onText(text);
    }
  }
  const reply = await stream.result();
  input.signal.throwIfAborted();
  llmLog[reply.stopReason === 'error' ? 'error' : 'info']('complete.end', {
    durationMs: Date.now() - startedAt,
    data: {
      provider: selection.provider.id,
      model: model.id,
      stopReason: reply.stopReason,
      usage: pickUsage(reply.usage),
      errorMessage: reply.errorMessage,
    },
  });
  if (reply.stopReason === 'error' || reply.stopReason === 'aborted')
    throw new Error(reply.errorMessage ?? '请求失败');
  if (!text.trim()) throw new Error('模型未返回正文，请重试');
  return text;
}

export function isInside(path: string, dir: string): boolean {
  const rest = relative(resolve(dir), resolve(path));
  return rest !== '' && !rest.startsWith('..') && !isAbsolute(rest);
}

/** Pi 还会加载项目里的 .pi/skills；Dela 的项目 Skill 只认 .agents/skills。 */
export function isPiProjectSkill(path: string, cwd: string): boolean {
  return isInside(path, join(cwd, '.pi', 'skills'));
}

export interface SessionContextOptions {
  cwd: string;
  skillPaths: string[];
  noDefaultSkills?: boolean;
  /** 远端发现只取技能目录，显式引用时再从同一台主机读取正文。 */
  remoteContext?: () => Pick<HelperSession, 'readContext' | 'readFile'> &
    Partial<Pick<HelperSession, 'stat'>>;
  disabledSkills: ReadonlySet<string>;
  disabledSkillPaths?: ReadonlySet<string>;
  /** 这些目录里的 Skill 按名称开关，其余按路径；Pi 此时还没贴来源标签。 */
  globalSkillDirs: string[];
}

export interface OpenSessionInput extends SessionContextOptions {
  sessionId?: string;
  sessionKind?: HookSessionKind;
  getTurnId?: () => string | undefined;
  rootSessionId?: string;
  getRootTurnId?: () => string | undefined;
  hooks?: readonly AgentHook[];
  file?: string;
  inMemory?: SessionManager;
  parentSession?: string;
  selection: SessionModel;
  appendSystemPrompt: string[];
  customTools: ToolDefinition[];
  shellPath: string;
  commandPrefix?: string;
  disabledTools: string[];
  mapToolPath?: (absolutePath: string) => string;
}

export function localBashOperations(pi: Sdk, shellPath: string): BashOperations {
  const operations = pi.createLocalBashOperations({ shellPath });
  return {
    async exec(command, cwd, options) {
      const env = await agentProcessEnv(options.env ?? process.env);
      // Windows 创建进程时会合并同名变量，Git Bash 中的 curl 只认小写 http_proxy。
      if (process.platform === 'win32' && (env.HTTP_PROXY || env.HTTPS_PROXY)) {
        command =
          'export http_proxy="$HTTP_PROXY" https_proxy="$HTTPS_PROXY" no_proxy="$NO_PROXY"\n' +
          command;
      }
      return operations.exec(command, cwd, { ...options, env });
    },
  };
}

const skillInput = z.strictObject({ names: z.array(z.string().min(1)).min(1) });
const basicTools = new Set(['read', 'write', 'edit', 'bash', 'grep', 'find', 'ls']);

export async function openPiSession(input: OpenSessionInput) {
  const pi = await loadPi();
  const runtime = await modelRuntime();
  const { model, thinking } = await resolveModel(input.selection);
  const agentDir = piAgentDir();
  const pendingUserMeta = new WeakMap<UserMessage, UserMessageMeta>();
  const definitions: ToolDefinition[] = input.remoteContext
    ? []
    : ([
        pi.createReadToolDefinition(input.cwd),
        pi.createWriteToolDefinition(input.cwd),
        pi.createEditToolDefinition(input.cwd),
        pi.createGrepToolDefinition(input.cwd),
        pi.createFindToolDefinition(input.cwd),
        pi.createLsToolDefinition(input.cwd),
        pi.createBashToolDefinition(input.cwd, {
          commandPrefix: input.commandPrefix,
          operations: localBashOperations(pi, input.shellPath),
        }),
      ] as ToolDefinition[]);
  // 保留本地后台命令和 SSH 会话对同名工具的覆盖。
  const byName = new Map([...definitions, ...input.customTools].map((tool) => [tool.name, tool]));
  const customTools = [...byName.values()].map((tool): ToolDefinition => ({
    ...tool,
    exposure: tool.exposure ?? (basicTools.has(tool.name) ? 'codemode' : 'deferred'),
  }));
  const active = [
    'run_code',
    'read_skills',
    'tool_search',
    ...customTools
      .filter((tool) => tool.exposure === 'model-only' || tool.exposure === 'direct')
      .map((tool) => tool.name),
  ].filter((name) => !input.disabledTools.includes(name));
  const settingsManager = pi.SettingsManager.inMemory({
    shellPath: input.shellPath,
    shellCommandPrefix: input.commandPrefix,
    defaultTools: active,
  });
  let context: { skills: Skill[]; agentsFiles: { path: string; content: string }[] } = {
    skills: [],
    agentsFiles: [],
  };
  // 只从当前会话启用的技能中解析名称，输入框不指定要读取的文件路径。
  const expandSkill = async (name: string, explicit = false) => {
    const skill = context.skills.find(
      (item) => item.name === name && (explicit || !item.disableModelInvocation),
    );
    const bytes =
      skill &&
      (await (
        input.remoteContext
          ? input.remoteContext().readFile(skill.filePath)
          : readFile(skill.filePath)
      ).catch(() => null));
    if (!skill || !bytes) return `Skill ${JSON.stringify(name)} is unavailable. Tell the user.\n`;
    const body = pi.stripFrontmatter(bytes.toString('utf8')).trim();
    return `<skill name=${JSON.stringify(name)} location=${JSON.stringify(skill.filePath)}>\nReferences are relative to ${skill.baseDir}.\n\n${body}\n</skill>\n\n`;
  };
  const baseLoader = new pi.DefaultResourceLoader({
    cwd: input.cwd,
    agentDir,
    settingsManager: pi.SettingsManager.inMemory({}),
    noExtensions: true,
    noPromptTemplates: true,
    noThemes: true,
    noSkills: true,
    noContextFiles: true,
    appendSystemPrompt: input.appendSystemPrompt,
    // 内联扩展不受 noExtensions 限制，由 Dela 自己提供。
    extensionFactories: [
      mcpExtension,
      async (api) => {
        await registerProgramTools(api, pi.createCodemodeExtension({ models: false }), active);
        api.registerTool({
          name: 'read_skills',
          label: 'read_skills',
          exposure: 'model-only',
          description:
            'Read instructions for one or more exact skill names from available_skills. Resolve relative paths against each returned directory.',
          parameters: z.toJSONSchema(skillInput, { io: 'input' }) as ToolDefinition['parameters'],
          async execute(_id, params) {
            const { names } = skillInput.parse(params);
            const unique = [...new Set(names)];
            const missing = unique.filter(
              (name) =>
                !context.skills.some((item) => item.name === name && !item.disableModelInvocation),
            );
            skillLog.debug('skill.read', {
              sessionId: input.sessionId,
              turnId: input.getTurnId?.(),
              data: { names: unique, ...(missing.length ? { missing } : {}) },
            });
            const bodies = await Promise.all(unique.map((name) => expandSkill(name)));
            return { content: [{ type: 'text', text: bodies.join('') }], details: undefined };
          },
        });
        api.on('before_agent_start', ({ systemPromptOptions }) => {
          const skills = context.skills.filter((skill) => !skill.disableModelInvocation);
          if (skills.length) {
            systemPromptOptions.sections.available_skills = skills
              .map(({ name, description }) => JSON.stringify({ name, description }))
              .join('\n');
          }
        });
        api.on('message_end', async ({ message }) => {
          if (message.role !== 'user') return;
          const { meta } = splitMeta(textOf(message.content));
          let instructions = '';
          for (const mention of meta.capabilities ?? []) {
            if (mention.kind === 'skill') instructions += await expandSkill(mention.name, true);
          }
          const clean = cleanUserMessage(message, instructions);
          if (clean === message) return;
          pendingUserMeta.set(message, meta);
          return { message: clean };
        });
        api.on('session_tree', () => {
          if (cleanSessionHistory(sessionManager))
            session.agent.state.messages = sessionManager.buildSessionProjection().messages;
        });
        api.on('context_with_system', (event) => {
          return {
            messages: event.messages.map((message) =>
              message.role === 'system'
                ? {
                    ...message,
                    toolsAdded: message.toolsAdded?.filter((tool) => active.includes(tool.name)),
                    toolsRemoved: message.toolsRemoved?.filter((tool) =>
                      active.includes(tool.name),
                    ),
                    sections: {
                      ...message.sections,
                      docs: null,
                      skills: null,
                      ...(!baseLoader.getSystemPrompt() &&
                      typeof message.sections?.preamble === 'string'
                        ? { preamble: systemPrompt.trim() }
                        : {}),
                    },
                  }
                : message,
            ),
          };
        });
        api.on('context', (event) => ({
          messages: event.messages.map((message) =>
            message.role === 'compactionSummary'
              ? {
                  role: 'user' as const,
                  content: `${summaryPrefix.trim()}\n\n<summary>\n${message.summary}\n</summary>`,
                  timestamp: message.timestamp,
                }
              : message,
          ),
        }));
        const readOrWrittenFiles = new Set<string>();
        const programs = new Map<string, ProgramDetails>();
        const toolStarts = new Map<string, number>();
        const sessionKind = input.sessionKind ?? 'main';
        const isRemote = Boolean(input.remoteContext);
        const fileKey = (path: string, cwd: string) => toolFilePath(path, cwd, input.mapToolPath);
        const remoteFiles: HookFileOps | undefined = input.remoteContext
          ? {
              async stat(path: string) {
                const remote = input.remoteContext!();
                if (remote.stat) {
                  const [entry] = await remote.stat([path]);
                  return entry
                    ? {
                        exists: entry.exists,
                        directory: entry.directory,
                        size: entry.size,
                        modifiedAt: entry.modifiedAt,
                      }
                    : { exists: false, directory: false, size: 0, modifiedAt: 0 };
                }
                try {
                  const bytes = await remote.readFile(path);
                  return { exists: true, directory: false, size: bytes.length, modifiedAt: 0 };
                } catch {
                  return { exists: false, directory: false, size: 0, modifiedAt: 0 };
                }
              },
              readFile: (path: string) => input.remoteContext!().readFile(path),
            }
          : undefined;
        const readBeforeEditHook: AgentHook = {
          id: 'builtin:read-before-edit',
          priority: 20,
          tools: ['read', 'write', 'edit'],
          preToolUse(ctx) {
            if (
              ctx.toolName === 'edit' &&
              typeof ctx.input.path === 'string' &&
              !readOrWrittenFiles.has(fileKey(ctx.input.path, ctx.cwd))
            ) {
              return { block: true, reason: "File hasn't been read yet" };
            }
          },
          postToolUse(ctx) {
            if (
              !ctx.isError &&
              (ctx.toolName === 'read' || ctx.toolName === 'write') &&
              typeof ctx.input.path === 'string'
            ) {
              readOrWrittenFiles.add(fileKey(ctx.input.path, ctx.cwd));
            }
          },
        };
        const sessionHooks: AgentHook[] = [readBeforeEditHook, ...(input.hooks ?? [])];
        api.on('session_compact', () => readOrWrittenFiles.clear());
        api.on('session_tree', () => readOrWrittenFiles.clear());
        api.on('tool_call', async (event, ctx) => {
          toolStarts.set(event.toolCallId, Date.now());
          const outcome = await runPreToolUseHooks(
            {
              sessionId: input.sessionId,
              turnId: input.getTurnId?.(),
              rootSessionId: input.rootSessionId,
              rootTurnId: input.getRootTurnId?.(),
              kind: sessionKind,
              cwd: ctx.cwd,
              isRemote,
              toolName: event.toolName,
              toolCallId: event.toolCallId,
              parentToolCallId: event.parentToolCallId,
              input: event.input as Record<string, unknown>,
              mapToolPath: input.mapToolPath,
              remoteFiles,
            },
            sessionHooks,
          );
          if (outcome.block) {
            toolStarts.delete(event.toolCallId);
            return {
              block: true,
              reason: outcome.reason,
              ...(outcome.terminate ? { terminate: true } : {}),
            };
          }
        });
        api.on('tool_result', async (event, ctx) => {
          const startedAt = toolStarts.get(event.toolCallId);
          toolStarts.delete(event.toolCallId);
          const durationMs = startedAt !== undefined ? Date.now() - startedAt : undefined;
          let details: unknown = event.details;
          if (event.parentToolCallId) {
            const program = programs.get(event.parentToolCallId) ?? {};
            if (!event.isError && pi.isEditToolResult(event)) {
              const stat = diffStatOf(event.details?.patch ?? null);
              if (stat && typeof event.input.path === 'string')
                (program.edits ??= {})[event.toolCallId] = { path: event.input.path, stat };
            } else if (!event.isError && event.toolName === 'web_search') {
              const sources = searchSources(event.structuredContent);
              if (sources) (program.searches ??= {})[event.toolCallId] = sources;
            } else if (event.toolName === 'bash') {
              const used = Object.values(program.bashes ?? {}).reduce(
                (sum, item) => sum + item.length,
                0,
              );
              const remaining = BASH_OUTPUT_TOTAL_LIMIT - used;
              if (remaining >= 256) {
                const preview = bashOutputPreview(
                  event.content,
                  event.isError,
                  event.details,
                  Math.min(BASH_OUTPUT_LIMIT, remaining),
                );
                if (preview !== undefined) (program.bashes ??= {})[event.toolCallId] = preview;
              }
            }
            if (program.edits || program.searches || program.bashes)
              programs.set(event.parentToolCallId, program);
          }
          let programPatched = false;
          if (event.toolName === 'run_code') {
            const program = programs.get(event.toolCallId);
            programs.delete(event.toolCallId);
            if (program) {
              details = { ...(typeof details === 'object' && details), ...program };
              programPatched = true;
            }
          }
          const hookPatch = await runPostToolUseHooks(
            {
              sessionId: input.sessionId,
              turnId: input.getTurnId?.(),
              rootSessionId: input.rootSessionId,
              rootTurnId: input.getRootTurnId?.(),
              kind: sessionKind,
              cwd: ctx.cwd,
              isRemote,
              toolName: event.toolName,
              toolCallId: event.toolCallId,
              parentToolCallId: event.parentToolCallId,
              input: event.input,
              content: event.content,
              details,
              structuredContent: event.structuredContent,
              isError: event.isError,
              durationMs,
              mapToolPath: input.mapToolPath,
              remoteFiles,
            },
            sessionHooks,
          );
          if (!programPatched && !hookPatch) return;
          return {
            ...(programPatched ? { details } : {}),
            ...(hookPatch?.content !== undefined
              ? { content: hookPatch.content as typeof event.content }
              : {}),
            ...(hookPatch?.details !== undefined ? { details: hookPatch.details } : {}),
            ...(hookPatch?.structuredContent !== undefined
              ? { structuredContent: hookPatch.structuredContent as typeof event.structuredContent }
              : {}),
            ...(hookPatch?.isError !== undefined ? { isError: hookPatch.isError } : {}),
          };
        });
      },
    ],
  });
  await baseLoader.reload();
  const resourceLoader: ResourceLoader = {
    getSkills: () => ({ skills: context.skills, diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: context.agentsFiles }),
    getExtensions: () => baseLoader.getExtensions(),
    getPrompts: () => baseLoader.getPrompts(),
    getThemes: () => baseLoader.getThemes(),
    getSystemPrompt: () => baseLoader.getSystemPrompt(),
    getSystemPromptSource: () => baseLoader.getSystemPromptSource(),
    getAppendSystemPrompt: () => {
      const append = baseLoader.getAppendSystemPrompt();
      return baseLoader.getSystemPrompt() ? [systemPrompt, ...append] : append;
    },
    getAppendSystemPromptSources: () => baseLoader.getAppendSystemPromptSources(),
    extendResources: (paths) => baseLoader.extendResources(paths),
    reload: () => baseLoader.reload(),
  };
  const sessionManager =
    input.inMemory ??
    (input.file
      ? pi.SessionManager.open(input.file, piSessionsDir(), input.cwd)
      : pi.SessionManager.create(
          input.cwd,
          piSessionsDir(),
          input.parentSession ? { parentSession: input.parentSession } : undefined,
        ));
  cleanSessionHistory(sessionManager);
  const { session } = await pi.createAgentSession({
    cwd: input.cwd,
    agentDir,
    model,
    thinkingLevel: thinking,
    modelRuntime: runtime,
    settingsManager,
    resourceLoader,
    sessionManager,
    customTools,
    excludeTools: input.disabledTools,
  });
  session.setActiveToolsByName(active);
  session.subscribe((event) => {
    if (event.type !== 'message_end' || event.message.role !== 'user') return;
    const meta = pendingUserMeta.get(event.message);
    if (!meta) return;
    pendingUserMeta.delete(event.message);
    // Pi 在通知订阅者后同步保存消息；元数据随后追加，避免改变压缩时的用户轮次边界。
    queueMicrotask(() => sessionManager.appendCustomEntry(USER_META, meta));
  });
  // 沿用 Pi 的压缩、分支摘要与重试，只给摘要请求追加交接规则。
  const stream = session.agent.streamFunction;
  session.agent.streamFunction = wrapStreamFunction(
    (model, context, options) =>
      stream(
        model,
        session.isCompacting
          ? {
              ...context,
              messages: [
                { role: 'system', content: compactionPrompt, timestamp: Date.now() },
                ...context.messages,
              ],
            }
          : context,
        { ...options, fetch: hostPorts().network.fetch },
      ),
    {
      sessionId: input.sessionId,
      getTurnId: input.getTurnId,
      kind: input.sessionKind ?? 'main',
      hooks: input.hooks,
      isCompacting: () => session.isCompacting,
    },
  );
  const refreshContext = async () => {
    context = await loadSessionContext(input);
    // Pi 在设置工具时从资源加载器重建系统提示。名单未变也要刷新 AGENTS.md。
    session.setActiveToolsByName(active);
  };
  return { session, refreshContext };
}

export async function loadSessionContext(input: SessionContextOptions) {
  const startedAt = Date.now();
  const pi = await loadPi();
  const agentDir = piAgentDir();
  if (input.remoteContext) {
    const remote = await input.remoteContext().readContext(input.cwd);
    const skills = new Map<string, Skill>();
    for (const file of remote.skills) {
      try {
        const { frontmatter } = pi.parseFrontmatter<Record<string, unknown>>(file.content);
        if (typeof frontmatter.description !== 'string' || !frontmatter.description.trim())
          continue;
        const baseDir = posix.dirname(file.path);
        const name =
          typeof frontmatter.name === 'string' && frontmatter.name
            ? frontmatter.name
            : posix.basename(baseDir);
        if (skills.has(name) || input.disabledSkills.has(name)) continue;
        skills.set(name, {
          name,
          description: frontmatter.description,
          filePath: file.path,
          baseDir,
          disableModelInvocation: frontmatter['disable-model-invocation'] === true,
          sourceInfo: {
            path: file.path,
            source: 'remote',
            scope: file.path.startsWith(input.cwd.replace(/\/+$/, '') + '/') ? 'project' : 'user',
            origin: 'top-level',
            baseDir,
          },
        });
      } catch (error) {
        skillLog.warn('skill.parse_failed', { data: { path: file.path }, error });
      }
    }
    const loaded = {
      skills: [...skills.values()],
      agentsFiles: [
        ...pi.loadProjectContextFiles({ cwd: input.cwd, agentDir }),
        ...remote.agentsFiles,
      ],
    };
    contextLog.debug('context.loaded', {
      durationMs: Date.now() - startedAt,
      data: {
        isRemote: true,
        skillCount: loaded.skills.length,
        agentsFileCount: loaded.agentsFiles.length,
      },
    });
    return loaded;
  }
  const loader = new pi.DefaultResourceLoader({
    cwd: input.cwd,
    agentDir,
    settingsManager: pi.SettingsManager.inMemory({}),
    noExtensions: true,
    noPromptTemplates: true,
    noThemes: true,
    noSkills: input.noDefaultSkills,
    additionalSkillPaths: input.skillPaths,
  });
  await loader.reload();
  const loaded = {
    skills: loader.getSkills().skills.filter((skill) => {
      const path = resolve(skill.filePath);
      if (isPiProjectSkill(path, input.cwd)) return false;
      return input.globalSkillDirs.some((dir) => isInside(path, dir))
        ? !input.disabledSkills.has(skill.name)
        : !input.disabledSkillPaths?.has(path);
    }),
    agentsFiles: loader.getAgentsFiles().agentsFiles,
  };
  contextLog.debug('context.loaded', {
    durationMs: Date.now() - startedAt,
    data: {
      isRemote: false,
      skillCount: loaded.skills.length,
      agentsFileCount: loaded.agentsFiles.length,
    },
  });
  return loaded;
}

export async function rewindLastUser(session: AgentSession): Promise<void> {
  const history = session.sessionManager;
  const user = history
    .getBranch()
    .findLast((entry) => entry.type === 'message' && entry.message.role === 'user');
  if (!user) throw new Error('没有可编辑的消息');
  await session.navigateTree(user.id);
}

export async function forkSessionFile(file: string, cwd: string, entryId: string): Promise<string> {
  const pi = await loadPi();
  const forked = pi.SessionManager.open(file, piSessionsDir(), cwd).createBranchedSession(entryId);
  if (!forked) throw new Error('分支会话没有写出文件');
  return forked;
}

export function writeSessionFile(header: FileEntry & { type: 'session' }, entries: FileEntry[]) {
  mkdirSync(piSessionsDir(), { recursive: true });
  const file = join(
    piSessionsDir(),
    `${header.timestamp.replace(/[:.]/g, '-')}_${header.id}.jsonl`,
  );
  writeFileSync(
    file,
    [header, ...entries]
      .map(
        (entry) => `${JSON.stringify(entry)}
`,
      )
      .join(''),
    {
      flag: 'wx',
    },
  );
  return file;
}

export async function verifyModel(input: {
  piProvider: string | null;
  baseUrl: string;
  apiKey: string;
  model: string;
  reasoning: boolean;
}): Promise<string> {
  const { completeSimple } = await import('@earendil-works/pi-ai/compat');
  const model: Model<Api> | undefined = input.piProvider
    ? (await modelRuntime()).getModel(input.piProvider, input.model)
    : {
        id: input.model,
        name: input.model,
        api: 'openai-completions',
        provider: 'dela-verify',
        baseUrl: input.baseUrl.replace(/\/+$/, ''),
        reasoning: input.reasoning,
        input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: LLM_DEFAULT_CONTEXT_WINDOW,
        maxTokens: 256,
      };
  if (!model) throw new Error('模型不在该厂商的目录中');
  const startedAt = Date.now();
  const reply = await completeSimple(
    model,
    { messages: [{ role: 'user', content: 'Reply with OK.', timestamp: Date.now() }] },
    {
      apiKey: input.apiKey,
      fetch: hostPorts().network.fetch,
      maxTokens: 256,
      signal: AbortSignal.timeout(30000),
    },
  );
  llmLog[reply.stopReason === 'error' ? 'warn' : 'debug']('verify.complete', {
    durationMs: Date.now() - startedAt,
    data: {
      piProvider: input.piProvider,
      model: model.id,
      stopReason: reply.stopReason,
      errorMessage: reply.errorMessage,
    },
  });
  if (reply.stopReason === 'error') throw new Error(reply.errorMessage ?? '请求失败');
  return reply.content
    .map((block) =>
      block.type === 'text' ? block.text : block.type === 'thinking' ? block.thinking : '',
    )
    .join('');
}

export async function completeWithProvider(input: {
  provider: StoredLlmProvider;
  modelId: string;
  system: string;
  user: string;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<string> {
  const { completeSimple } = await import('@earendil-works/pi-ai/compat');
  const model: Model<Api> | undefined = input.provider.piProvider
    ? (await modelRuntime()).getModel(input.provider.piProvider, input.modelId)
    : {
        id: input.modelId,
        name: input.modelId,
        api: 'openai-completions',
        provider: piProviderName(input.provider),
        baseUrl: input.provider.baseUrl.replace(/\/+$/, ''),
        reasoning: false,
        input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: LLM_DEFAULT_CONTEXT_WINDOW,
        maxTokens: input.maxTokens ?? LLM_DEFAULT_OUTPUT_TOKENS,
        compat: { supportsDeveloperRole: false },
      };
  if (!model) throw new Error('模型不在当前提供商的模型列表中');
  const reply = await completeSimple(
    model,
    {
      systemPrompt: input.system,
      messages: [{ role: 'user', content: input.user, timestamp: Date.now() }],
    },
    {
      apiKey: input.provider.apiKey,
      fetch: hostPorts().network.fetch,
      maxTokens: input.maxTokens ?? LLM_DEFAULT_OUTPUT_TOKENS,
      signal: input.signal,
    },
  );
  input.signal?.throwIfAborted();
  if (reply.stopReason === 'error' || reply.stopReason === 'aborted')
    throw new Error(reply.errorMessage ?? '模型请求失败');
  return reply.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
}
