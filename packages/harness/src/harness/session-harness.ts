import { createHash } from 'node:crypto';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { Api, Model, ToolResultMessage } from '@earendil-works/pi-ai';
import type {
  AgentSession,
  BeforeAgentStartEvent,
  ExtensionAPI,
  ProjectedSessionEntry,
  SessionBeforeCompactEvent,
  SessionEntry,
  SessionManager,
  ToolCallEvent,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import {
  appToolOwner,
  connectedMcpTools,
  hasEnabledMcpServers,
  mcpToolDescriptors,
} from '../capabilities/mcp';
import { cleanUserMessage } from '../agent/session/message-meta';
import { MINIMAL_TOOLS } from '../capabilities/tools';
import { errorMessage } from '@dela-agent/platform/contract';
import { type AdoptionOptions, BackgroundCompactor } from './compaction/background-compactor';
import {
  computeCompactionBudgets,
  estimateMessageTokens,
  estimatePayloadTokens,
  estimateProjectedFootprint,
} from './compaction/budget';
import {
  appendHostContextAppendix,
  appendixTokenBudget,
  coveredUserRequests,
  generateCheckpointSummary,
  type HostContext,
  preTurnBoundaries,
  shortenCheckpointSummary,
  summaryMessage,
  type Summarize,
} from './compaction/checkpoint';
import { DEFAULT_TOOL_OUTPUT_MAX_BYTES, projectOutputHint } from './compaction/output-externalizer';
import * as wire from './compaction/wire-request';
import type { HarnessToolDescriptor, SkillCatalogItem } from './contracts';
import { PrefixWindowManager } from './prefix-freeze/window';
import { branchStore, createRunCodeTool } from './ptc/run-code-tool';
import { buildSkillCatalog } from './skill-catalog/catalog';
import {
  createSkillTool,
  guardSkillManagedTool,
  SessionSkillReceipts,
  type SkillToolOptions,
} from './skill-catalog/skill-tool';
import { estimateTextTokens, normalizeSkillKey } from './token-estimate';
import { renderDeferredToolCatalog } from './tool-search/catalog';
import { assertSafeJsonNumbers } from './tool-search/coercion';
import { planToolSearch } from './tool-search/plan';
import { createMcpInvokeTool, createToolSearchTool } from './tool-search/tools';
import { createToolTelemetry, type ToolTelemetryError } from './tool-telemetry';

export { BUILTIN_TOOL_NAMES } from './compaction/wire-request';

export type SessionTool = ToolDefinition & Pick<HarnessToolDescriptor, 'requiredSkill'>;

interface HarnessOptions extends Pick<
  SkillToolOptions,
  'getLiveSkills' | 'isSkillDisabled' | 'readSkillContent'
> {
  sessionId: string;
  isLocalReadable?: boolean;
  appsOnDemand?: boolean;
  sessionManager: SessionManager;
  model: Model<Api>;
  customTools: SessionTool[];
  getDisabledTools(): ReadonlySet<string>;
  getAgentsFiles(): { path: string; content: string }[];
  getSystemPreamble(): string | undefined;
  clearReadFiles(): void;
  getActiveTasks?: () => HostContext['activeTasks'];
}

const isAppSkill = ({ origin }: SkillCatalogItem) => origin === 'app' || origin === 'builtin';

const signature = ({ description, parameters }: ToolDefinition) =>
  JSON.stringify({ description, parameters });

function withSafeArguments(tool: SessionTool): SessionTool {
  return {
    ...tool,
    prepareArguments(args) {
      assertSafeJsonNumbers(args);
      return tool.prepareArguments?.(args) ?? args;
    },
  };
}

export class SessionHarness {
  private readonly receipts = new SessionSkillReceipts();
  private readonly window = new PrefixWindowManager();
  private readonly registered = new Map<string, ToolDefinition>();
  private confirmedMessages = 0;
  private turnOutputTokens = 0;
  private pendingToolResults = 0;
  private readonly background: BackgroundCompactor;
  private readonly summarize: Summarize = (request, signal) =>
    this.session.modelRuntime.completeSimple(this.model, request, {
      maxTokens: request.maxOutputTokens,
      signal,
      maxRetries: 1,
      onPayload: (payload) => wire.fitSummaryRequest(payload, this.model, request.maxOutputTokens),
    });
  private model: Model<Api>;
  private session!: AgentSession;
  private api!: ExtensionAPI;
  private baseTools: HarnessToolDescriptor[] = [];
  private turn?: ReturnType<PrefixWindowManager['planTurn']>;
  private lastMcpDescriptors: HarnessToolDescriptor[] = [];
  private lastPrompt?: BeforeAgentStartEvent['systemPromptOptions'];
  private baseSystemPrompt?: string;
  private pi!: typeof import('@earendil-works/pi-ai');
  private wireEstimator!: Awaited<ReturnType<typeof wire.loadWireEstimator>>;
  private lastRequest?: wire.RequestPrefix & {
    pendingMessages?: readonly AgentMessage[];
    inputTokens?: number;
  };
  private frozenInlineSignatures = new Map<string, string>();
  readonly customTools: SessionTool[];
  readonly telemetry: ReturnType<typeof createToolTelemetry>;
  compactionFailure?: Error;

  constructor(private readonly options: HarnessOptions) {
    this.telemetry = createToolTelemetry(options.sessionId, appToolOwner);
    this.invoke = createMcpInvokeTool({
      observeTool: this.telemetry?.finish,
      resolveDeferredTool: async (name) => ({
        descriptor: (await this.searchState()).deferredByName.get(name),
      }),
    });
    this.model = options.model;
    this.skill = createSkillTool({
      receipts: this.receipts,
      getLiveSkills: () => this.options.getLiveSkills(),
      isSkillDisabled: (key) => this.options.isSkillDisabled?.(key) ?? false,
      getManagedToolsForSkill: () =>
        this.liveBaseTools.flatMap(({ definition, requiredSkill }) =>
          requiredSkill ? [{ ...definition, requiredSkill }] : [],
        ),
      isPtcActive: () => this.ptcActive,
      readSkillContent: options.readSkillContent,
    });

    this.background = new BackgroundCompactor({
      sessionId: options.sessionId,
      summarize: this.summarize,
    });
    this.customTools = options.customTools.map(withSafeArguments).map((tool) =>
      tool.requiredSkill
        ? {
            ...guardSkillManagedTool(tool, tool.requiredSkill, this.receipts),
            requiredSkill: tool.requiredSkill,
            exposure: 'deferred',
          }
        : tool,
    );
  }

  async registerExtension(api: ExtensionAPI) {
    this.api = api;
    this.wireEstimator = await wire.loadWireEstimator(this.model.api);
    const { shortHash } = await import('@earendil-works/pi-ai/utils/hash');
    this.pi = await import('@earendil-works/pi-ai');
    const { descriptors } = await this.discoverMcp({ waitForDiscovery: true });
    const initial = planToolSearch(descriptors, this.modelContext, { ptcActive: this.ptcActive });
    for (const { definition } of initial.inlineTools) this.register(definition);
    this.registerDeferred(initial.deferredTools);
    this.registerRequestHooks(api, shortHash);
    this.registerToolGuards(api);
    this.registerSessionHooks(api);
  }

  async bind(session: AgentSession) {
    this.session = session;
    const names = new Set([
      ...wire.BUILTIN_TOOL_NAMES,
      ...this.customTools.map((tool) => tool.name),
    ]);
    this.baseTools = [...names].map((name) => {
      const definition = session.getToolDefinition(name)!;
      const custom = this.customTools.findLast((tool) => tool.name === name);
      return {
        definition,
        source: custom ? 'domain' : 'builtin',
        requiredSkill: custom?.requiredSkill,
      };
    });
    this.plan((await this.discoverMcp({ waitForDiscovery: false })).descriptors);
    this.restoreSkills();
  }

  restoreSkills() {
    const skills = this.options.getLiveSkills();
    this.receipts.restoreFromBranchMessages(this.session.messages, (name) =>
      skills.find((item) => item.key === normalizeSkillKey(name)),
    );
  }

  private reset(reason: 'compaction' | 'model' | 'tree') {
    this.window.resetWindow(reason);
    this.confirmedMessages = 0;
    this.turn = undefined;
    this.lastRequest = undefined;
    this.resetToolBudget();
    this.background.cancel();
    if (reason !== 'model') {
      this.options.clearReadFiles();
      this.restoreSkills();
    }
  }

  private get budgets() {
    return computeCompactionBudgets(this.model.contextWindow, this.model.maxTokens);
  }

  private get smallWindow() {
    return this.model.contextWindow <= 8_192;
  }

  private get promptSettings() {
    return {
      pi: this.pi,
      smallWindow: this.smallWindow,
      getSystemPreamble: () => this.options.getSystemPreamble(),
    };
  }

  private resetToolBudget() {
    this.turnOutputTokens = 0;
    this.pendingToolResults = 0;
  }

  get toolOutputLimits() {
    const { hardLine, maxToolOutputTokens } = this.budgets;
    const used = this.lastRequest?.inputTokens;
    let maxTokens = maxToolOutputTokens;
    if (used !== undefined && !this.session.isIdle) {
      // Pi 并行执行时先启动全部调用，再交付结果。未完成的调用各留一份额度。
      const remaining = hardLine - used - this.turnOutputTokens - 192;
      const share = Math.floor(remaining / Math.max(1, this.pendingToolResults)) - 48;
      maxTokens = Math.max(0, Math.min(maxToolOutputTokens, share));
    }
    return {
      maxTokens,
      maxBytes: Math.min(DEFAULT_TOOL_OUTPUT_MAX_BYTES, maxTokens * 4),
      // 小窗口要给后续的 session_read 留空间，图片等占用也要从预览额度中扣除。
      maxPreviewTokens: this.smallWindow ? Math.floor(maxTokens / 8) : undefined,
    };
  }

  get compactionSettings() {
    const budgets = this.budgets;
    return {
      enabled: true,
      reserveTokens: Math.max(1024, this.model.contextWindow - budgets.hardLine),
      keepRecentTokens: budgets.keepRecentTokens,
    };
  }

  private get modelContext() {
    const { provider, id, contextWindow, maxTokens } = this.model;
    return { provider, modelId: id, contextWindow, maxOutputTokens: maxTokens };
  }

  private get ptcActive() {
    return !this.options.getDisabledTools().has('run_code');
  }

  private get liveBaseTools() {
    const disabled = this.options.getDisabledTools();
    return this.baseTools.filter(
      ({ definition: { name } }) => MINIMAL_TOOLS.has(name) || !disabled.has(name),
    );
  }

  private register(tool: ToolDefinition) {
    const previous = this.registered.get(tool.name);
    if (
      previous?.execute === tool.execute &&
      previous.prepareArguments === tool.prepareArguments &&
      previous.exposure === tool.exposure &&
      previous.description === tool.description &&
      (previous.parameters === tool.parameters || signature(previous) === signature(tool))
    )
      return;
    this.api.registerTool(withSafeArguments(tool));
    this.registered.set(tool.name, tool);
  }

  private registerDeferred(descriptors: readonly HarnessToolDescriptor[]) {
    for (const { definition } of descriptors) {
      if (!this.frozenInlineSignatures.has(definition.name))
        this.register({ ...definition, exposure: 'deferred' });
    }
  }

  private get includeAppsInPrompt() {
    return this.options.isLocalReadable !== false && !this.options.appsOnDemand;
  }

  private get advertisedSkills() {
    const skills = this.options.getLiveSkills();
    return this.options.appsOnDemand ? skills.filter((item) => !isAppSkill(item)) : skills;
  }

  private async discoverMcp(options: Parameters<typeof mcpToolDescriptors>[0]) {
    const result = await mcpToolDescriptors({
      ...options,
      includeApps: this.includeAppsInPrompt,
    });
    this.lastMcpDescriptors = result.descriptors;
    return result;
  }

  private async liveTools(purpose: 'search' | 'code') {
    // 按需查询可看到应用，但结果不能进入下一轮或压缩后的系统提示。
    const { descriptors, serverNames } = await mcpToolDescriptors({
      waitForConnecting: true,
      includeApps:
        this.options.isLocalReadable === false
          ? false
          : this.options.appsOnDemand && purpose === 'code'
            ? 'connected'
            : true,
    });
    this.registerDeferred(descriptors);
    const tools = [...this.liveBaseTools, ...descriptors].map((tool): HarnessToolDescriptor => {
      const frozen = this.frozenInlineSignatures.get(tool.definition.name);
      return {
        ...tool,
        inlineSchemaChanged: frozen !== undefined && frozen !== signature(tool.definition),
        emitToolCall: (event) => this.session.extensionRunner.emitToolCall(event),
      };
    });
    return { tools, serverNames };
  }

  private async searchState() {
    const { tools, serverNames } = await this.liveTools('search');
    const inlineNames = new Set(this.frozenInlineSignatures.keys());
    const unavailable = new Set(inlineNames);
    for (const name of ['run_code', 'skill', 'tool_search', 'mcp_invoke']) unavailable.delete(name);
    const deferred = tools.filter(({ definition, inlineSchemaChanged }) => {
      unavailable.delete(definition.name);
      if (inlineSchemaChanged) inlineNames.delete(definition.name);
      return !inlineNames.has(definition.name);
    });
    for (const name of unavailable) inlineNames.delete(name);
    const plan = planToolSearch(
      deferred.map((tool) => ({ ...tool, loading: 'on_demand' as const })),
      this.modelContext,
      { ptcActive: this.ptcActive },
    );
    return { ...plan, inlineNames, unavailable, serverNames };
  }

  private readonly skill: ToolDefinition;
  private get searchableSkills() {
    return this.options.appsOnDemand
      ? this.options
          .getLiveSkills()
          .filter((item) => !item.disableModelInvocation && isAppSkill(item))
      : [];
  }

  private readonly search = createToolSearchTool({
    getLiveState: () => this.searchState(),
    getSkills: () => this.searchableSkills,
  });
  private readonly invoke: ToolDefinition;

  private runCode(inlineTools: HarnessToolDescriptor[]) {
    const { sessionManager, sessionId } = this.options;
    return createRunCodeTool({
      observeTool: this.telemetry?.finish,
      getOutputLimits: () => this.toolOutputLimits,
      inlineTools,
      compactDescription: this.smallWindow,
      getLiveTools: async () => (await this.liveTools('code')).tools,
      appendEntry: (type, data) => sessionManager.appendCustomEntry(type, data),
      sessionId,
      isLocalReadable: this.options.isLocalReadable,
    });
  }

  private planWindowTools(
    descriptors: HarnessToolDescriptor[],
    frozen?: ReadonlyMap<string, string>,
  ) {
    const ptcActive = this.ptcActive;
    const tools = [...this.liveBaseTools, ...descriptors].filter(
      (tool) => !this.options.appsOnDemand || !tool.requiredSkill,
    );
    const plan = planToolSearch(tools, this.modelContext, { ptcActive });
    const hadSearch = frozen?.has('tool_search');
    const needsSearch =
      this.searchableSkills.length > 0 ||
      plan.deferred ||
      hasEnabledMcpServers(this.options.isLocalReadable !== false) ||
      descriptors.length > 0;
    const gateways = [this.skill];
    if (ptcActive) {
      const existing =
        frozen?.has('run_code') && (hadSearch || !needsSearch)
          ? this.registered.get('run_code')
          : undefined;
      gateways.push(existing ?? this.runCode(plan.inlineTools));
    }
    if (hadSearch || needsSearch) gateways.push(this.search);
    if (!ptcActive && (hadSearch || needsSearch || frozen?.has('mcp_invoke')))
      gateways.push(this.invoke);
    return { plan, gateways };
  }

  private plan(descriptors: HarnessToolDescriptor[], prompt = this.lastPrompt) {
    this.lastPrompt = prompt;
    const model = this.modelContext;
    const ptcActive = this.ptcActive;
    const { plan, gateways } = this.planWindowTools(
      descriptors,
      this.window.snapshot && this.frozenInlineSignatures,
    );
    const skills = buildSkillCatalog(this.advertisedSkills, model.contextWindow);
    const inlineTools = [
      ...plan.inlineTools.map(({ definition, serverName }) => ({
        ...definition,
        serverName,
        signature: signature(definition),
      })),
      ...gateways.map((tool) => ({ ...tool, signature: signature(tool) })),
    ];
    const turn = this.window.planTurn({
      fingerprint: {
        ...model,
        ptcActive,
        upstreamPromptHash: createHash('sha256')
          .update(JSON.stringify([prompt?.customPrompt, prompt?.appendSystemPrompt]))
          .digest('hex'),
      },
      inlineTools,
      deferredTools: new Map(
        plan.deferredTools.map(({ definition, serverName }) => [
          definition.name,
          { signature: signature(definition), serverName, execute: definition.execute },
        ]),
      ),
      deferredCatalogMessage: renderDeferredToolCatalog(plan.deferredTools),
      skillCatalog: skills.rendered,
      skillSignatures: skills.signatures,
      agentsFiles: this.options.getAgentsFiles(),
    });
    this.turn = turn;
    this.frozenInlineSignatures = new Map(
      turn.inlineTools.map((tool) => [tool.name, tool.signature]),
    );
    for (const tool of turn.inlineTools) {
      if (tool.serverName || gateways.some((g) => g.name === tool.name)) this.register(tool);
    }
    this.registerDeferred(descriptors);
    const names = [...this.frozenInlineSignatures.keys()];
    const live = new Set([...names, ...descriptors.map((t) => t.definition.name)]);
    for (const [name, tool] of this.registered)
      if (!live.has(name) && tool.exposure !== 'hidden')
        this.register({ ...tool, exposure: 'hidden' });
    // Pi 保留已激活工具的旧顺序。仅在顺序变化时清空再按窗口重建。
    if (this.session.getActiveToolNames().some((name, i) => name !== names[i]))
      this.session.setActiveToolsByName([]);
    this.session.setActiveToolsByName(names);
    if (prompt) wire.applyWindowPrompt(prompt, this.model, names, turn);
    return turn;
  }

  private projectToolResult(message: ToolResultMessage) {
    const { sessionId, isLocalReadable } = this.options;
    return projectOutputHint(message, sessionId, isLocalReadable, this.budgets.maxToolOutputTokens);
  }

  private project(messages: readonly AgentMessage[], preview = false) {
    const turn = this.turn ?? this.plan(this.lastMcpDescriptors);
    return this.window.project(messages, turn, preview).map((message) => {
      if (message.role === 'toolResult') return this.projectToolResult(message);
      if (message.role !== 'compactionSummary') return message;
      const summary = message.summary.replace(
        /(?<=session_read with sessionId )"[^"\n]+"(?= \(supports query,| for earlier turns)/,
        () => JSON.stringify(this.options.sessionId),
      );
      return summaryMessage(summary, message.timestamp);
    });
  }

  private registerRequestHooks(api: ExtensionAPI, shortHash: (id: string) => string) {
    const activeTools = () =>
      wire.toolDeclarations(this.session.agent.state.tools, this.promptSettings);
    api.on('before_agent_start', async (event, ctx) => {
      this.applyReadyCompaction();
      this.resetToolBudget();
      const current = await this.discoverMcp({ waitForDiscovery: false });
      const turn = this.plan(current.descriptors, event.systemPromptOptions);
      this.baseSystemPrompt = wire.renderBasePrompt(event, this.promptSettings);
      if (this.session.messages.length) {
        const systemPrompt = wire.windowSystemPrompt(this.baseSystemPrompt, turn);
        await this.compactBeforeTurn(
          event,
          current.descriptors,
          { systemPrompt, tools: activeTools() },
          ctx.signal,
        );
      }
    });
    api.on('context', ({ messages }) => ({ messages: this.project(messages) }));
    api.on('context_with_system', ({ messages }) => {
      if (!this.turn) return;
      const context = wire.prepareContext(messages, this.turn, this.promptSettings, activeTools);
      if (!context) return;
      this.baseSystemPrompt = context.basePrompt;
      this.lastRequest = context.request;
      return { messages: context.messages };
    });
    api.on('before_provider_request', ({ payload }) => {
      this.resetToolBudget();
      if (!this.lastRequest) return;
      this.lastRequest.inputTokens = wire.fitRequest(payload, this.model, {
        pendingMessages: this.lastRequest.pendingMessages,
        confirmedMessages: this.confirmedMessages,
        hardLine: this.budgets.hardLine,
        shortHash,
      });
      return payload;
    });
    api.on('message_end', ({ message }) => {
      if (message.role === 'toolResult') {
        this.turnOutputTokens +=
          estimatePayloadTokens(this.projectToolResult(message).content) + 32;
        this.pendingToolResults--;
        return;
      }
      if (message.role !== 'assistant') return;
      // Anthropic 重试时可能重新组装同一批消息，直到回复结束才释放它们。
      if (this.lastRequest?.pendingMessages) {
        if (
          message.stopReason !== 'error' &&
          (message.stopReason !== 'aborted' || message.content.length > 0)
        )
          this.confirmedMessages = this.lastRequest.pendingMessages.length;
        delete this.lastRequest.pendingMessages;
      }
      const { pending, tokens } = wire.estimateToolCallTokens(message, this.pendingToolResults);
      this.pendingToolResults = pending;
      this.turnOutputTokens += tokens;
      if (this.turn)
        this.window.confirmResponse(this.turn.planId, {
          stopReason: message.stopReason,
          contentLength: message.content.length,
        });
    });
  }

  blockTool(event: ToolCallEvent, code: ToolTelemetryError, reason: string) {
    this.telemetry?.refuse(event, code);
    return { block: true, reason };
  }

  private registerToolGuards(api: ExtensionAPI) {
    // Pi 逐个准备内置工具。参数校验失败时会跳过 tool_call，直接发出 tool_execution_end。
    let currentPreCallError: { id: string; reason: string } | undefined;
    api.on('tool_execution_start', ({ toolCallId, toolName, args }) => {
      currentPreCallError = undefined;
      if (!wire.BUILTIN_TOOL_NAMES.includes(toolName)) return;
      try {
        assertSafeJsonNumbers(args);
      } catch (error) {
        currentPreCallError = { id: toolCallId, reason: errorMessage(error) };
      }
    });
    api.on('tool_execution_end', (event, ctx) => {
      currentPreCallError = undefined;
      // run_code 和 mcp_invoke 在派发点统一记录 Pi 子调用和定义变化后的直接调用。
      if (!this.telemetry || event.parentToolCallId !== undefined) return;
      this.telemetry.finish({
        ...event,
        aborted: event.isError && ctx.signal?.aborted,
        errorCode:
          event.toolName === 'mcp_invoke' && event.result?.details?.code === 'TOOL_UNAVAILABLE'
            ? 'TOOL_UNAVAILABLE'
            : undefined,
        skillRequired:
          event.isError &&
          event.toolName !== 'mcp_invoke' &&
          event.result?.details?.code === 'SKILL_REQUIRED',
      });
    });
    api.on('tool_call', (event) => {
      const { toolCallId, toolName, input } = event;
      const check = currentPreCallError;
      currentPreCallError = undefined;
      if (check?.id === toolCallId) return this.blockTool(event, 'INVALID_ARGUMENTS', check.reason);
      try {
        assertSafeJsonNumbers(input);
      } catch (error) {
        return this.blockTool(event, 'INVALID_ARGUMENTS', errorMessage(error));
      }
      if (!MINIMAL_TOOLS.has(toolName) && this.options.getDisabledTools().has(toolName))
        return this.blockTool(event, 'TOOL_DISABLED', `Tool "${toolName}" is unavailable.`);
      const requirement = this.baseTools.find((t) => t.definition.name === toolName)?.requiredSkill;
      if (
        requirement &&
        !this.options
          .getLiveSkills()
          .some(
            (item) =>
              !item.disableModelInvocation &&
              item.key === normalizeSkillKey(requirement.name) &&
              (!requirement.origin || item.origin === requirement.origin),
          )
      )
        return this.blockTool(
          event,
          'SKILL_UNAVAILABLE',
          `Skill "${requirement.name}" is unavailable.`,
        );
    });
  }

  private registerSessionHooks(api: ExtensionAPI) {
    api.on('session_before_compact', async (event) => {
      this.compactionFailure = undefined;
      const cancel = () => this.background.cancel();
      event.signal.addEventListener('abort', cancel, { once: true });
      try {
        event.signal.throwIfAborted();
        return { compaction: await this.checkpoint(event) };
      } catch (error) {
        // Pi 吞掉扩展异常并改用默认摘要。明确取消，让命令层报告实际原因。
        if (!event.signal.aborted)
          this.compactionFailure = error instanceof Error ? error : new Error(String(error));
        return { cancel: true };
      } finally {
        event.signal.removeEventListener('abort', cancel);
      }
    });
    api.on('session_compact', () => {
      this.reset('compaction');
      this.plan(this.lastMcpDescriptors);
    });
    api.on('session_tree', () => this.reset('tree'));
    api.on('model_select', async ({ model }) => {
      if (model.api !== this.model.api)
        this.wireEstimator = await wire.loadWireEstimator(model.api);
      this.model = model;
      this.session.settingsManager.applyOverrides({ compaction: this.compactionSettings });
      this.reset('model');
    });
  }

  private hostContext(
    entries: readonly SessionEntry[],
    activeTasks = this.options.getActiveTasks?.(),
  ): HostContext {
    const loadedSkills = this.options
      .getLiveSkills()
      .filter((item) => this.receipts.hasLoaded(item.key, item.origin))
      .map((item) => item.name);
    return {
      sessionId: this.options.sessionId,
      activeTasks: activeTasks?.map(({ id, kind, label }) => ({ id, kind, label })),
      loadedSkills,
      ptcStoreKeys: Object.keys(branchStore(entries)),
    };
  }

  private async summarizePrefix(
    branchEntries: SessionEntry[],
    covered: ProjectedSessionEntry[],
    messages: AgentMessage[],
    signal: AbortSignal,
    customInstructions?: string,
  ) {
    const previous = messages.findLast((message) => message.role === 'compactionSummary');
    const recentUserRequests = coveredUserRequests(previous?.summary, branchEntries, covered);
    const result = await generateCheckpointSummary({
      messages,
      budgets: this.budgets,
      customInstructions,
      summarize: this.summarize,
      signal,
    });
    const summary = appendHostContextAppendix(result.summary, {
      maxAppendixTokens: appendixTokenBudget(this.budgets),
      ...this.hostContext(branchEntries),
      recentUserRequests,
    });
    return { summary, body: result.summary, usage: result.usage };
  }

  private projectTail(entries: readonly ProjectedSessionEntry[]) {
    return entries
      .flatMap((entry) => entry.messages)
      .map((message) =>
        message.role === 'toolResult' ? this.projectToolResult(message) : message,
      );
  }

  private async compactBeforeTurn(
    event: BeforeAgentStartEvent,
    descriptors: HarnessToolDescriptor[],
    current: wire.RequestPrefix,
    signal = new AbortController().signal,
  ) {
    const { sessionManager, agent, messages } = this.session;
    const budgets = this.budgets;
    const incoming =
      'message' in event
        ? event.message
        : cleanUserMessage({
            role: 'user',
            content: [{ type: 'text', text: event.prompt }, ...(event.images ?? [])],
            timestamp: Date.now(),
          });
    const projected = this.project([...messages, incoming], true).map(wire.shortenPreview);
    const beforeWireTokens = await this.measureRequest(current, projected);
    if (beforeWireTokens <= budgets.hardLine) return;

    const { entries } = sessionManager.buildSessionProjection();
    const boundaries = preTurnBoundaries(entries);
    if (!boundaries.length) return;
    const next = this.nextWindow(descriptors, event);
    const measure = (summary: string, kept: number) =>
      this.measureRequest(next, [
        summaryMessage(summary, 0),
        ...next.messages,
        ...this.projectTail(entries.slice(kept)).map(wire.shortenPreview),
        incoming,
      ]);
    const overhead = await measure('', entries.length);
    if (overhead >= budgets.hardLine) return;

    // 只在用户或助手消息前截断，保留能装下的最近历史和完整工具调用。
    async function findCut(start: number, summary: string, limit: number) {
      let end = boundaries.length - 1;
      while (start < end) {
        const middle = Math.floor((start + end) / 2);
        if ((await measure(summary, boundaries[middle]!)) <= limit) end = middle;
        else start = middle + 1;
      }
      return start;
    }
    let cut = await findCut(
      0,
      '',
      Math.min(
        overhead + budgets.keepRecentTokens,
        budgets.hardLine - budgets.summaryBudget - appendixTokenBudget(budgets),
      ),
    );
    const branch = sessionManager.getBranch();
    this.background.cancel();
    // Pi 此时已标记为忙，调用 session.compact() 会等待本轮自身结束。
    for (;;) {
      const kept = boundaries[cut]!;
      const covered = entries.slice(0, kept);
      const prefix = covered
        .flatMap((entry) => entry.messages)
        .filter((message) => message.role !== 'system');
      const result = await this.summarizePrefix(branch, covered, prefix, signal).catch(
        () => undefined,
      );
      if (!result || signal.aborted) return;
      let { summary } = result;
      let afterWireTokens = await measure(summary, kept);
      if (afterWireTokens > budgets.hardLine && kept < entries.length) {
        // 扩大覆盖范围后必须重新摘要，否则新覆盖的消息会从模型上下文消失。
        cut = await findCut(cut + 1, summary, budgets.hardLine);
        continue;
      }
      if (afterWireTokens > budgets.hardLine) {
        summary = shortenCheckpointSummary(
          result.body,
          budgets,
          overhead,
          this.hostContext(branch),
        );
        if (!summary) return;
        afterWireTokens = await measure(summary, kept);
      }
      if (afterWireTokens > budgets.hardLine || afterWireTokens >= beforeWireTokens) return;
      const tokensBefore = await this.measureRequest(current, projected.slice(0, -1));
      if (signal.aborted) return;
      sessionManager.appendCompaction(
        summary,
        entries[kept]?.sourceEntry.id ?? null,
        tokensBefore,
        { harnessCheckpoint: true, preTurnOverflow: true },
        true,
        result.usage,
      );
      agent.state.messages = sessionManager.buildSessionProjection().messages;
      this.reset('compaction');
      this.plan(descriptors, event.systemPromptOptions);
      return;
    }
  }

  private async checkpoint({
    branchEntries,
    preparation,
    signal,
    customInstructions,
  }: SessionBeforeCompactEvent) {
    if (!customInstructions?.trim()) {
      const ready = await this.background.awaitInFlightIfMatching(
        branchEntries,
        15_000,
        this.budgets,
        () => this.adoptionOptions(branchEntries),
      );
      signal.throwIfAborted();
      if (ready.adopted) {
        const { artifact } = ready;
        return {
          summary: artifact.summaryWithAppendix,
          firstKeptEntryId: artifact.firstKeptEntryId,
          tokensBefore: artifact.tokensBefore,
          estimatedTokensAfter: artifact.estimatedTokensAfter,
          usage: artifact.usage,
          details: { harnessCheckpoint: true, backgroundAdopted: true },
        };
      }
    }
    this.background.cancel();
    const { firstKeptEntryId, tokensBefore } = preparation;
    const messages = [...preparation.messagesToSummarize, ...preparation.turnPrefixMessages];
    const projection = this.options.sessionManager.buildSessionProjection();
    const kept = projection.entries.findIndex((entry) => entry.sourceEntry.id === firstKeptEntryId);
    const previous = projection.messages.findLast(
      (message) => message.role === 'compactionSummary',
    );
    if (previous) messages.unshift(previous);
    const { summary, usage } = await this.summarizePrefix(
      branchEntries,
      projection.entries.slice(0, kept),
      messages,
      signal,
      customInstructions,
    );
    const estimatedTokensAfter = projection.entries
      .slice(kept)
      .flatMap((entry) => entry.messages)
      .reduce((sum, message) => sum + estimateMessageTokens(message), estimateTextTokens(summary));
    return {
      summary,
      firstKeptEntryId,
      tokensBefore,
      estimatedTokensAfter,
      usage,
      details: { harnessCheckpoint: true },
    };
  }

  private nextWindow(descriptors: HarnessToolDescriptor[], event?: BeforeAgentStartEvent) {
    const { plan, gateways } = this.planWindowTools(descriptors);
    const visible = [...plan.inlineTools.map(({ definition }) => definition), ...gateways].filter(
      (tool) => tool.exposure !== 'hidden',
    );
    const tools = wire.toolDeclarations(visible, this.promptSettings);
    const base = event
      ? wire.renderBasePrompt(
          event,
          this.promptSettings,
          tools.map(({ name }) => name),
        )
      : (this.baseSystemPrompt ?? this.session.systemPrompt);
    const systemPrompt = wire.windowSystemPrompt(base, {
      agentsFiles: this.options.getAgentsFiles(),
      skillCatalog: buildSkillCatalog(this.advertisedSkills, this.model.contextWindow).rendered,
    });
    const catalog = renderDeferredToolCatalog(plan.deferredTools);
    const messages: AgentMessage[] = catalog
      ? [{ role: 'user', content: catalog, timestamp: 0 }]
      : [];
    return { systemPrompt, tools, messages };
  }

  private async measureRequest(prefix: wire.RequestPrefix, messages: AgentMessage[]) {
    const { session, model, pi } = this;
    const tokens = await wire.measureStreamWireTokens(session, model, pi, prefix, messages);
    return tokens ?? this.estimateRequest(prefix, messages);
  }

  private estimateRequest(prefix: wire.RequestPrefix, messages: AgentMessage[]) {
    return this.wireEstimator({
      model: this.model,
      sessionId: this.session.sessionId,
      thinkingLevel: this.session.thinkingLevel,
      thinkingBudgets: this.session.settingsManager.getThinkingBudgets(),
      systemPrompt: prefix.systemPrompt,
      tools: prefix.tools,
      messages,
    });
  }

  private adoptionOptions(entries: readonly SessionEntry[]): AdoptionOptions {
    this.lastMcpDescriptors = connectedMcpTools(this.includeAppsInPrompt).descriptors;
    const next = this.nextWindow(this.lastMcpDescriptors);
    return {
      hostContext: this.hostContext(entries),
      measureAdoptedTokens: (summary, tailEntries) => {
        const projection = this.options.sessionManager.buildSessionProjection();
        const tail = this.projectTail(projection.entries.slice(-tailEntries.length));
        return this.estimateRequest(next, [summaryMessage(summary, 0), ...next.messages, ...tail]);
      },
    };
  }

  maybeStartBackgroundCompaction(extra?: Pick<HostContext, 'activeTasks'>) {
    const { messages, sessionManager } = this.session;
    const turn = this.turn;
    const prefix = this.window.snapshot && this.lastRequest;
    const footprint = estimateProjectedFootprint({ ...prefix, messages });
    const branchEntries = sessionManager.getBranch();
    return this.background.maybeStart({
      ...this.hostContext(branchEntries, extra?.activeTasks),
      branchEntries,
      footprint,
      budgets: this.budgets,
      sharedPrefix:
        prefix &&
        ((covered) =>
          this.turn === turn ? { ...prefix, messages: this.project(covered) } : undefined),
    });
  }

  adoptReadyCompaction() {
    if (this.session.isIdle) return this.applyReadyCompaction();
  }

  private applyReadyCompaction() {
    if (!this.background.ready) return;
    const { sessionManager, agent } = this.session;
    const entries = sessionManager.getBranch();
    const ready = this.background.tryAdoptReady(
      entries,
      this.budgets,
      this.adoptionOptions(entries),
    );
    if (!ready.adopted) return;
    const artifact = ready.artifact;
    sessionManager.appendCompaction(
      artifact.summaryWithAppendix,
      artifact.firstKeptEntryId,
      artifact.tokensBefore,
      { harnessCheckpoint: true, background: true },
      false,
      artifact.usage,
    );
    agent.state.messages = sessionManager.buildSessionProjection().messages;
    this.reset('compaction');
    this.plan(this.lastMcpDescriptors);
    return artifact.estimatedTokensAfter;
  }

  dispose() {
    this.background.dispose();
    this.window.resetWindow('dispose');
  }
}
