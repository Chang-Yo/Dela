/** Pi Coding Agent 接线：内核就是 pi-coding-agent SDK；这里只做加载、提供商注册与按 cwd 建会话，工具与会话树仍归 Pi。 */
import { isAbsolute, join, posix, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { linkSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import type {
  AgentSession,
  ResourceLoader,
  FileEntry,
  SessionManager,
} from '@earendil-works/pi-coding-agent';
import type { Api, Model, UserMessage } from '@earendil-works/pi-ai';
import type { LlmCatalogProvider } from '@dela-agent/platform/protocol/llm';
import type { StoredLlmProvider } from './llm-config';
import {
  llmModelSettings,
  LLM_DEFAULT_CONTEXT_WINDOW,
  LLM_DEFAULT_OUTPUT_TOKENS,
} from '@dela-agent/platform/protocol/llm-models';
import { hostPorts } from '@dela-agent/platform/ports';
import { discoverSkills } from '../capabilities/discovery';
import {
  appSkillDirectories,
  appSkillOwner,
  isGlobalSkillDisabled,
  isRegisteredBuiltinSkill,
} from '../capabilities/skills';
import {
  BUILTIN_TOOL_NAMES,
  SessionHarness,
  externalizeLargeToolOutput,
  normalizeSkillKey,
  type SessionTool,
  type SkillCatalogItem,
} from '../harness';
import type { BackgroundTaskView } from '@dela-agent/platform/protocol/agent';
import type { HelperSession } from '@dela-agent/platform/remote/helper';
import systemPrompt from './prompts/system.md?raw';
import {
  cleanSessionHistory,
  cleanUserMessage,
  splitMeta,
  textOf,
  USER_META,
  type UserMessageMeta,
} from './session/message-meta';

type Sdk = typeof import('@earendil-works/pi-coding-agent');

let sdk: Promise<Sdk> | undefined;
/** Pi 包是纯 ESM：主进程 CJS 产物只能动态 import。 */
export function loadPi(): Promise<Sdk> {
  sdk ??= import('@earendil-works/pi-coding-agent');
  return sdk;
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

export async function llmCatalog(): Promise<LlmCatalogProvider[]> {
  const runtime = await modelRuntime();
  if (!hostPorts().offlineModelCatalog)
    void runtime.refresh({ allowNetwork: true }).catch(() => undefined);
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
    allowModelNetwork: !hostPorts().offlineModelCatalog,
    refreshOnCreate: false,
  }).then(async (runtime) => {
    await runtime.refresh({ allowNetwork: false });
    if (!hostPorts().offlineModelCatalog)
      void runtime.refresh({ allowNetwork: true }).catch(() => undefined);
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
  const { model, thinking } = await resolveModel(selection);
  const runtime = await modelRuntime();
  input.signal.throwIfAborted();
  const stream = runtime.streamSimple(
    model,
    {
      systemPrompt: input.systemPrompt,
      messages: [{ role: 'user', content: input.prompt, timestamp: Date.now() }],
    },
    { signal: input.signal, reasoning: thinking === 'off' ? undefined : thinking },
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

export interface OpenSessionInput {
  cwd: string;
  file?: string;
  inMemory?: SessionManager;
  parentSession?: string;
  selection: SessionModel;
  appendSystemPrompt: string[];
  customTools: SessionTool[];
  sessionId?: string;
  getActiveTasks?: () => BackgroundTaskView[];
  shellPath: string;
  commandPrefix?: string;
  skillPaths: string[];
  noDefaultSkills?: boolean;
  appsOnDemand?: boolean;
  /** 远端只返回技能目录与规则正文，技能文件由远端工具按需读取。 */
  loadRemoteContext?: () => ReturnType<HelperSession['readContext']>;
  readRemoteSkill?: (path: string) => Promise<string>;
  disabledSkills: ReadonlySet<string>;
  getDisabledSkills?: () => ReadonlySet<string>;
  getDisabledSkillPaths?: () => ReadonlySet<string>;
  getDisabledTools?: () => ReadonlySet<string>;
  disabledSkillPaths?: ReadonlySet<string>;
  /** 这些目录里的 Skill 按名称开关，其余按路径；Pi 此时还没贴来源标签。 */
  globalSkillDirs: string[];
  disabledTools: string[];
  /** 每个工具执行前等待它完成，用于先拍完本轮的目录快照再动文件。 */
  beforeTool?: () => Promise<void> | undefined;
  mapToolPath?: (absolutePath: string) => string;
}

/** 与 Pi 文件工具接受的路径写法对齐；远端项目再映射到 helper 实际访问的路径。 */
export function toolFilePath(
  input: string,
  cwd: string,
  mapPath?: OpenSessionInput['mapToolPath'],
) {
  let path = input.replace(/^@/, '').replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' ');
  if (process.platform === 'win32' && !path.includes('\\'))
    path = path.replace(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/|$)/i, '$1:/');
  if (
    path === '~' ||
    path.startsWith('~/') ||
    (process.platform === 'win32' && path.startsWith('~\\'))
  )
    path = join(homedir(), path.slice(2));
  if (path.startsWith('file://')) path = fileURLToPath(path);
  const absolute = isAbsolute(path) ? resolve(path) : resolve(cwd, path);
  return mapPath ? mapPath(absolute) : absolute;
}

export async function openPiSession(input: OpenSessionInput) {
  const pi = await loadPi();
  const runtime = await modelRuntime();
  const { model, thinking } = await resolveModel(input.selection);
  const agentDir = piAgentDir();
  const pendingUserMeta = new WeakMap<UserMessage, UserMessageMeta>();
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
  const sessionId = input.sessionId ?? sessionManager.getSessionId();
  const readOrWrittenFiles = new Set<string>();
  let context: {
    skills: SkillCatalogItem[];
    agentsFiles: { path: string; content: string }[];
    remoteContent?: Map<string, string>;
  } = { skills: [], agentsFiles: [] };
  const getLiveSkills = () => {
    const names = input.getDisabledSkills?.() ?? input.disabledSkills;
    const paths = input.getDisabledSkillPaths?.() ?? input.disabledSkillPaths;
    return context.skills.filter(
      (item) =>
        !item.ownerSignal?.aborted &&
        (item.origin === 'project'
          ? !paths?.has(item.filePath)
          : !isGlobalSkillDisabled(names, item)),
    );
  };
  const harness = new SessionHarness({
    sessionId,
    isLocalReadable: !input.loadRemoteContext,
    appsOnDemand: input.appsOnDemand,
    sessionManager,
    model,
    customTools: input.customTools,
    getActiveTasks: input.getActiveTasks,
    clearReadFiles: () => readOrWrittenFiles.clear(),
    getDisabledTools: () => input.getDisabledTools?.() ?? new Set(input.disabledTools),
    getAgentsFiles: () => context.agentsFiles,
    getSystemPreamble: () => (baseLoader.getSystemPrompt() ? undefined : systemPrompt.trim()),
    getLiveSkills,
    isSkillDisabled: (key) =>
      context.skills.some((item) => item.key === key) &&
      !getLiveSkills().some((item) => item.key === key),
    readSkillContent: input.loadRemoteContext
      ? async ({ filePath }) => {
          const content = context.remoteContent?.get(filePath);
          if (content !== undefined) return content;
          if (!input.readRemoteSkill) throw new Error('无法读取远端技能正文');
          return input.readRemoteSkill(filePath);
        }
      : undefined,
  });
  const settingsManager = pi.SettingsManager.inMemory({
    shellPath: input.shellPath,
    shellCommandPrefix: input.commandPrefix,
    defaultTools: BUILTIN_TOOL_NAMES,
    compaction: harness.compactionSettings,
  });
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
      (api) => harness.registerExtension(api),
      (api) => {
        api.on('message_end', ({ message }) => {
          if (message.role !== 'user') return;
          const clean = cleanUserMessage(message);
          if (clean === message) return;
          pendingUserMeta.set(message, splitMeta(textOf(message.content)).meta);
          return { message: clean };
        });
        api.on('session_tree', () => {
          if (cleanSessionHistory(sessionManager))
            session.agent.state.messages = sessionManager.buildSessionProjection().messages;
        });
        const fileKey = (path: string, cwd: string) => toolFilePath(path, cwd, input.mapToolPath);
        api.on('tool_result', (event, ctx) => {
          if (
            (event.toolName === 'read' || event.toolName === 'write') &&
            !event.isError &&
            typeof event.input.path === 'string'
          )
            readOrWrittenFiles.add(fileKey(event.input.path, ctx.cwd));
          const ext = externalizeLargeToolOutput({
            ...harness.toolOutputLimits,
            sessionId,
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            parentToolCallId: event.parentToolCallId,
            content: event.content,
            details: event.details,
            isLocalReadable: !input.loadRemoteContext,
          });
          if (ext.externalized) return { content: ext.content, details: ext.details };
        });
        api.on('tool_call', async (event, ctx) => {
          if (pi.isToolCallEventType('edit', event)) {
            if (!readOrWrittenFiles.has(fileKey(event.input.path, ctx.cwd)))
              return harness.blockTool(event, 'EDIT_REQUIRES_READ', "File hasn't been read yet");
            harness.telemetry?.allow(event);
          }
          const confirm = hostPorts().confirmCommand;
          if (confirm && event.toolName === 'bash') {
            if (
              typeof event.input.command !== 'string' ||
              !(await confirm(sessionId, event.input.command, ctx.signal))
            )
              return harness.blockTool(
                event,
                'PERMISSION_DENIED',
                'The user did not allow this command.',
              );
            harness.telemetry?.allow(event);
          }
          await input.beforeTool?.();
        });
      },
    ],
  });
  await baseLoader.reload();
  const resourceLoader: ResourceLoader = {
    getSkills: () => ({ skills: [], diagnostics: [] }),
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
  const { session } = await pi.createAgentSession({
    cwd: input.cwd,
    agentDir,
    model,
    thinkingLevel: thinking,
    modelRuntime: runtime,
    settingsManager,
    resourceLoader,
    sessionManager,
    customTools: harness.customTools,
  });
  await harness.bind(session);
  session.subscribe((event) => {
    if (event.type !== 'message_end' || event.message.role !== 'user') return;
    const meta = pendingUserMeta.get(event.message);
    if (!meta) return;
    pendingUserMeta.delete(event.message);
    // Pi 在通知订阅者后同步保存消息；元数据随后追加，避免改变压缩时的用户轮次边界。
    queueMicrotask(() => sessionManager.appendCustomEntry(USER_META, meta));
  });
  const refreshContext = async () => {
    let next: typeof context;
    if (input.loadRemoteContext) {
      const remote = await input.loadRemoteContext();
      const skills = new Map<string, SkillCatalogItem>();
      const remoteContent = new Map<string, string>();
      for (const file of remote.skills) {
        try {
          const { frontmatter, body } = pi.parseFrontmatter<Record<string, unknown>>(file.content);
          if (typeof frontmatter.description !== 'string' || !frontmatter.description.trim())
            continue;
          const baseDir = posix.dirname(file.path);
          const name =
            typeof frontmatter.name === 'string' && frontmatter.name
              ? frontmatter.name
              : posix.basename(baseDir);
          const key = normalizeSkillKey(name);
          if (skills.has(key)) continue;
          if (body.trim()) remoteContent.set(file.path, file.content);
          skills.set(key, {
            key,
            origin: 'remote',
            name,
            description: frontmatter.description,
            filePath: file.path,
            baseDir,
            disableModelInvocation: frontmatter['disable-model-invocation'] === true,
          });
        } catch (error) {
          console.warn('[remotes] 无法解析技能文件头：' + file.path, error);
        }
      }
      next = {
        skills: [...skills.values()],
        remoteContent,
        agentsFiles: [
          ...pi.loadProjectContextFiles({ cwd: input.cwd, agentDir }),
          ...remote.agentsFiles,
        ],
      };
    } else {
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
      const additional = loader
        .getSkills()
        .skills.filter(
          (skill) =>
            !isPiProjectSkill(skill.filePath, input.cwd) &&
            (skill.sourceInfo.scope === 'project' ||
              input.skillPaths.some(
                (dir) => isInside(skill.filePath, dir) || resolve(dir) === resolve(skill.filePath),
              )),
        );
      const directories = input.noDefaultSkills
        ? []
        : [...input.globalSkillDirs, ...appSkillDirectories()];
      const skills = await discoverSkills(directories, additional);
      next = {
        skills: skills.map((skill): SkillCatalogItem => {
          const filePath = resolve(skill.filePath);
          const owner = appSkillOwner(filePath);
          const origin = owner
            ? 'app'
            : isRegisteredBuiltinSkill(skill.name, filePath)
              ? 'builtin'
              : directories.some((dir) => isInside(filePath, dir))
                ? 'user'
                : 'project';
          return {
            ...skill,
            filePath,
            key: normalizeSkillKey(skill.name),
            origin,
            ownerSignal: owner?.signal,
          };
        }),
        agentsFiles: loader.getAgentsFiles().agentsFiles,
      };
    }
    context = next;
    harness.restoreSkills();
  };
  return { session, refreshContext, harness };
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
  const file = join(
    piSessionsDir(),
    `${header.timestamp.replace(/[:.]/g, '-')}_${header.id}.jsonl`,
  );
  const temporary = `${file}.${randomUUID()}.tmp`;
  const content = [header, ...entries].map((entry) => JSON.stringify(entry)).join('\n') + '\n';
  try {
    writeFileSync(temporary, content, { flag: 'wx', mode: 0o600 });
    linkSync(temporary, file);
  } finally {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // Windows 可能暂时占用临时文件，清理失败不能改变会话写入结果。
    }
  }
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
  const reply = await completeSimple(
    model,
    { messages: [{ role: 'user', content: 'Reply with OK.', timestamp: Date.now() }] },
    { apiKey: input.apiKey, maxTokens: 256, signal: AbortSignal.timeout(30000) },
  );
  if (reply.stopReason === 'error') throw new Error(reply.errorMessage ?? '请求失败');
  return reply.content
    .map((block) =>
      block.type === 'text' ? block.text : block.type === 'thinking' ? block.thinking : '',
    )
    .join('');
}
