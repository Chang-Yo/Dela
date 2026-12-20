import { createHash } from 'node:crypto';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { Api, Model, Tool, ToolResultMessage } from '@earendil-works/pi-ai';
import type {
  AgentSession,
  BeforeAgentStartEvent,
  ExtensionAPI,
  ProjectedSessionEntry,
  SessionBeforeCompactEvent,
  SessionEntry,
  SessionManager,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { connectedMcpTools, hasEnabledMcpServers, mcpToolDescriptors } from '../capabilities/mcp';
import summaryPrefix from '../agent/prompts/summary-prefix.md?raw';
import { cleanUserMessage } from '../agent/session/message-meta';
import { MINIMAL_TOOLS } from '../capabilities/tools';
import { isJsonObject, type JsonObject } from '../config-files';
import { errorMessage } from '../protocol/contract';
import { type AdoptionOptions, BackgroundCompactor } from './compaction/background-compactor';
import {
  computeCompactionBudgets,
  responsesToolCallProviders,
  estimateMessageTokens,
  estimatePayloadTokens,
  estimateProjectedFootprint,
  loadWireEstimator,
  RESERVE_TOKENS,
  SAFETY_MARGIN_TOKENS,
} from './compaction/budget';
import {
  appendHostContextAppendix,
  appendixTokenBudget,
  coveredUserRequests,
  generateCheckpointSummary,
  type HostContext,
  type Summarize,
} from './compaction/checkpoint';
import {
  DEFAULT_TOOL_OUTPUT_MAX_BYTES,
  externalizedReadId,
  projectOutputHint,
} from './compaction/output-externalizer';
import type { HarnessToolDescriptor } from './contracts';
import { PrefixWindowManager } from './prefix-freeze/window';
import { branchStore, createRunCodeTool } from './ptc/run-code-tool';
import { buildSkillCatalog } from './skill-catalog/catalog';
import {
  createSkillTool,
  guardSkillManagedTool,
  SessionSkillReceipts,
  type SkillToolOptions,
} from './skill-catalog/skill-tool';
import {
  estimateJsonTextTokens,
  estimateTextTokens,
  normalizeSkillKey,
  sliceTextTokens,
} from './token-estimate';
import { renderDeferredToolCatalog } from './tool-search/catalog';
import { assertSafeJsonNumbers } from './tool-search/coercion';
import { planToolSearch } from './tool-search/plan';
import { createMcpInvokeTool, createToolSearchTool } from './tool-search/tools';

export const BUILTIN_TOOL_NAMES = ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'];

const smallWindowDescriptions: Record<string, string> = {
  read: 'Read relative or absolute paths. Text up to 2000 lines or 50 KB, 1-based line offset and line limit. Attaches jpg/png/gif/webp/bmp.',
  bash: 'Run Bash in cwd. Timeout in seconds. Returns last 2000 lines or 50 KB of stdout/stderr, plus full file path if truncated.',
  edit: 'Replace unique, non-overlapping exact matches in one file. Merge nearby edits.',
  write: 'Create or overwrite a file, creating missing parent directories.',
  grep: 'Search files respecting .gitignore. Returns paths and line numbers, 100 matches or 50 KB, 500 chars per line.',
  find: 'Glob files respecting .gitignore. Returns up to 1000 relative paths or 50 KB.',
  ls: 'List sorted entries including dotfiles, / suffix for directories. Up to 500 entries or 50 KB.',
};

export type SessionTool = ToolDefinition & Pick<HarnessToolDescriptor, 'requiredSkill'>;

interface HarnessOptions extends Pick<
  SkillToolOptions,
  'getLiveSkills' | 'isSkillDisabled' | 'readSkillContent'
> {
  sessionId: string;
  isLocalReadable?: boolean;
  sessionManager: SessionManager;
  model: Model<Api>;
  customTools: SessionTool[];
  getDisabledTools(): ReadonlySet<string>;
  getAgentsFiles(): { path: string; content: string }[];
  getSystemPreamble(): string | undefined;
  clearReadFiles(): void;
  getActiveTasks?: () => HostContext['activeTasks'];
}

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

function projectContext(files: ReturnType<HarnessOptions['getAgentsFiles']>) {
  if (!files.length) return '';
  const instructions = files.map(
    ({ path, content }) =>
      `<project_instructions path="${path}">\n${content}\n</project_instructions>`,
  );
  return `<project_context>\nProject-specific instructions and guidelines:\n\n${instructions.join('\n\n')}\n</project_context>`;
}

function compactToolText(message: ToolResultMessage) {
  if (!isJsonObject(message.details)) return;
  const { budgetNotice, externalizedOutput } = message.details;
  if (isJsonObject(budgetNotice))
    return JSON.stringify({ budgetExhausted: true, nextOffset: budgetNotice.nextOffset });
  if (isJsonObject(externalizedOutput) && externalizedOutput.complete !== false)
    return `[Externalized; session_read ${externalizedReadId(message.toolCallId, externalizedOutput.contentSha256)}]`;
}

function shortenToolDeclarations(tools: Tool[]) {
  // 小窗口只介绍一次工具，保留用法、输出上限和副作用。
  for (const tool of tools) {
    if (tool.name === 'run_code')
      tool.description = tool.description.replace(/^  \/\/ [^\n]*\n/gm, '');
    if (!BUILTIN_TOOL_NAMES.includes(tool.name)) continue;
    tool.description = smallWindowDescriptions[tool.name] ?? tool.description;
    tool.parameters = JSON.parse(
      JSON.stringify(tool.parameters, (key, value) =>
        key === 'description' && typeof value === 'string' ? undefined : value,
      ),
    );
  }
}

function shortenPreview(message: AgentMessage): AgentMessage {
  if (message.role !== 'toolResult') return message;
  const stub = compactToolText(message);
  if (!stub) return message;
  const text = message.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n');
  if (estimatePayloadTokens(stub) >= estimatePayloadTokens(text)) return message;
  const images = message.content.filter((block) => block.type === 'image');
  return { ...message, content: [{ type: 'text', text: stub }, ...images] };
}

function summaryMessage(summary: string, timestamp: number) {
  return {
    role: 'user' as const,
    content: `${summaryPrefix.trim()}\n\n<summary>\n${summary}\n</summary>`,
    timestamp,
  };
}

function reconcileOutputTokens(
  payload: JsonObject,
  model: Model<Api>,
  inputTokens: number,
  requestedMaxOutput = model.maxTokens,
) {
  const { contextWindow, maxTokens, api } = model;
  const { lMax } = computeCompactionBudgets(contextWindow, maxTokens);
  const margin =
    contextWindow > RESERVE_TOKENS + SAFETY_MARGIN_TOKENS
      ? SAFETY_MARGIN_TOKENS
      : Math.max(128, contextWindow > lMax ? Math.floor(0.05 * lMax) : 256);
  const available = contextWindow - inputTokens;
  let target = payload;
  let key: string;
  let minimum = 1;
  switch (api) {
    case 'openai-completions':
      key = payload.max_completion_tokens === undefined ? 'max_tokens' : 'max_completion_tokens';
      break;
    case 'openai-responses':
    case 'azure-openai-responses':
    case 'openai-codex-responses':
      key = 'max_output_tokens';
      minimum = 16;
      break;
    case 'anthropic-messages':
      key = 'max_tokens';
      break;
    case 'google-generative-ai':
    case 'google-vertex':
      if (!isJsonObject(payload.config)) return false;
      target = payload.config;
      key = 'maxOutputTokens';
      break;
    default:
      return false;
  }
  const current = target[key];
  if (typeof current !== 'number') return false;
  // Pi 组装前固定预留 4096，短窗口和缩短预览后的请求需要按实际余量重算。
  const limit = Math.max(minimum, Math.min(requestedMaxOutput, available - margin));
  if (limit !== current) target[key] = limit;
  const thinking = payload.thinking;
  if (
    api === 'anthropic-messages' &&
    isJsonObject(thinking) &&
    thinking.type === 'enabled' &&
    typeof thinking.budget_tokens === 'number' &&
    thinking.budget_tokens >= limit
  ) {
    thinking.budget_tokens = limit - 1;
    return true;
  }
  return limit !== current;
}

function wireToolResults(payload: JsonObject) {
  const objects = (value: unknown): JsonObject[] =>
    Array.isArray(value) ? value.filter(isJsonObject) : [];
  const textBlocks = (content: unknown) =>
    objects(content).filter(
      (block) =>
        (block.type === 'text' || block.type === 'input_text') && typeof block.text === 'string',
    );
  const calls: ({ kind: 'id'; id: unknown } | { kind: 'responses'; callId: unknown })[] = [];
  const results: { matchesText(rawText: string): boolean; setText(text: string): boolean }[] = [];

  function add(target: JsonObject, field = 'content') {
    results.push({
      matchesText(rawText) {
        const content = target[field];
        if (typeof content !== 'string' && !Array.isArray(content)) return false;
        const wireText =
          typeof content === 'string'
            ? content
            : textBlocks(content)
                .map((block) => block.text)
                .join('\n');
        const matches = (text: string) =>
          wireText === text ||
          wireText === text + '\n(tool image omitted: model does not support images)' ||
          wireText === text + '\n(image attached after the tool results)';
        return (
          matches(rawText) ||
          matches(
            rawText.replace(
              /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
              '',
            ),
          )
        );
      },
      setText(text) {
        const content = target[field];
        let replacement: unknown = text;
        if (Array.isArray(content)) {
          const [first, ...rest] = textBlocks(content);
          if (!first) return false;
          replacement = content
            .filter((block) => !rest.includes(block))
            .map((block) => (block === first ? { ...first, text } : block));
        } else if (typeof content !== 'string') return false;
        if (estimatePayloadTokens(replacement) >= estimatePayloadTokens(content)) return false;
        target[field] = replacement;
        return true;
      },
    });
  }

  for (const message of objects(payload.messages)) {
    if (message.role === 'assistant') {
      for (const call of objects(message.tool_calls)) calls.push({ kind: 'id', id: call.id });
      for (const block of objects(message.content))
        if (block.type === 'tool_use') calls.push({ kind: 'id', id: block.id });
    }
    if (message.role === 'tool') add(message);
    if (message.role !== 'user') continue;
    for (const block of objects(message.content)) if (block.type === 'tool_result') add(block);
  }
  for (const item of objects(payload.input)) {
    if (item.type === 'function_call' || item.type === 'custom_tool_call')
      calls.push({ kind: 'responses', callId: item.call_id });
    if (item.type === 'function_call_output' || item.type === 'custom_tool_call_output')
      add(item, 'output');
  }
  for (const message of objects(payload.contents)) {
    for (const { functionCall, functionResponse } of objects(message.parts)) {
      if (isJsonObject(functionCall)) calls.push({ kind: 'id', id: functionCall.id });
      if (!isJsonObject(functionResponse)) continue;
      const { response } = functionResponse;
      if (isJsonObject(response)) add(response, 'error' in response ? 'error' : 'output');
    }
  }
  return { calls, results };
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
      onPayload: (payload) => {
        if (isJsonObject(payload))
          reconcileOutputTokens(
            payload,
            this.model,
            estimatePayloadTokens(payload),
            request.maxOutputTokens,
          );
        return payload;
      },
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
  private estimateAssembledWireTokens!: Awaited<ReturnType<typeof loadWireEstimator>>;
  private lastRequest?: {
    systemPrompt: string;
    tools: Tool[];
    pendingMessages?: readonly AgentMessage[];
    inputTokens?: number;
  };
  private frozenInlineSignatures = new Map<string, string>();
  readonly customTools: SessionTool[];
  compactionFailure?: Error;

  constructor(private readonly options: HarnessOptions) {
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

  private get budgets() {
    return computeCompactionBudgets(this.model.contextWindow, this.model.maxTokens);
  }

  private get smallWindow() {
    return this.model.contextWindow <= 8_192;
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

  private async discoverMcp(options: Parameters<typeof mcpToolDescriptors>[0]) {
    const result = await mcpToolDescriptors(options);
    this.lastMcpDescriptors = result.descriptors;
    return result;
  }

  private async liveTools() {
    const { descriptors, serverNames } = await this.discoverMcp({ waitForConnecting: true });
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
    const { tools, serverNames } = await this.liveTools();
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
  private readonly search = createToolSearchTool({ getLiveState: () => this.searchState() });
  private readonly invoke = createMcpInvokeTool({
    resolveDeferredTool: async (name) => ({
      descriptor: (await this.searchState()).deferredByName.get(name),
    }),
  });

  private runCode(inlineTools: HarnessToolDescriptor[]) {
    const { sessionManager, sessionId } = this.options;
    return createRunCodeTool({
      getOutputLimits: () => this.toolOutputLimits,
      inlineTools,
      compactDescription: this.smallWindow,
      getLiveTools: async () => (await this.liveTools()).tools,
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
    const tools = [...this.liveBaseTools, ...descriptors];
    const plan = planToolSearch(tools, this.modelContext, { ptcActive });
    const hadSearch = frozen?.has('tool_search');
    const needsSearch = plan.deferred || hasEnabledMcpServers() || descriptors.length > 0;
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
    const skills = buildSkillCatalog(this.options.getLiveSkills(), model.contextWindow);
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
    if (prompt) {
      const { id, name, provider } = this.model;
      prompt.model = { id, name, provider };
      prompt.selectedTools = names;
      prompt.contextFiles = turn.agentsFiles;
      delete prompt.sections.docs;
      if (turn.skillCatalog)
        prompt.sections.available_skills = turn.skillCatalog.slice(
          '<available_skills>\n'.length,
          -'\n</available_skills>'.length,
        );
      else delete prompt.sections.available_skills;
    }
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

  private fitToolResults(
    messages: readonly AgentMessage[],
    payload: unknown,
    shortHash: (id: string) => string,
  ) {
    const count = () => estimatePayloadTokens(payload);
    const { hardLine } = this.budgets;
    let tokens = count();
    if (tokens <= hardLine || !isJsonObject(payload)) return tokens;
    const { calls, results } = wireToolResults(payload);
    if (!results.length) return tokens;
    const allowedProviders = responsesToolCallProviders(this.model.api);
    const normalizePart = (part: string) =>
      part
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 64)
        .replace(/_+$/, '');

    // Pi 会在下一条助手或用户消息前补齐缺失的结果，切换模型还可能改写或省略编号。
    const toolResults: { index: number; message: ToolResultMessage; wireIndex: number }[] = [];
    const effectiveIdByRawId = new Map<string, string>();
    let wireCallCursor = 0;
    let pendingCalls: string[] = [];
    let answered = new Set<string>();
    let wireIndex = 0;
    function flushOrphans() {
      for (const callId of pendingCalls) if (!answered.has(callId)) wireIndex++;
      pendingCalls = [];
      answered = new Set();
    }
    for (const [index, message] of messages.entries()) {
      if (message.role === 'assistant') {
        flushOrphans();
        if (message.stopReason === 'error' || message.stopReason === 'aborted') continue;
        const foreign = message.provider !== this.model.provider || message.api !== this.model.api;
        const sameModel = !foreign && message.model === this.model.id;
        for (const block of message.content) {
          if (block.type !== 'toolCall') continue;
          const rawId = block.id;
          const wireCall = calls[wireCallCursor++];
          let effectiveId = rawId;
          if (!sameModel && wireCall?.kind === 'id' && typeof wireCall.id === 'string')
            effectiveId = wireCall.id;
          else if (
            !sameModel &&
            wireCall?.kind === 'responses' &&
            typeof wireCall.callId === 'string'
          ) {
            effectiveId = wireCall.callId;
            const item = rawId.split('|')[1];
            if (item !== undefined && allowedProviders.has(this.model.provider)) {
              const normalized = foreign ? 'fc_' + shortHash(item) : normalizePart(item);
              effectiveId +=
                '|' +
                (normalized.startsWith('fc_') ? normalized : normalizePart('fc_' + normalized));
            }
          }
          if (effectiveId !== rawId) effectiveIdByRawId.set(rawId, effectiveId);
          pendingCalls.push(effectiveId);
        }
      } else if (message.role === 'user' || message.role === 'custom') {
        flushOrphans();
      } else if (message.role === 'toolResult') {
        answered.add(effectiveIdByRawId.get(message.toolCallId) || message.toolCallId);
        toolResults.push({ index, message, wireIndex: wireIndex++ });
      }
    }

    // 先缩短本次新增的结果。只有仍超限时，才改动模型已经收到的前缀。
    const claimed = new Set<number>();
    for (const compactHistory of [false, true]) {
      for (const { index, message, wireIndex: predicted } of toolResults) {
        const confirmed = index < this.confirmedMessages;
        if (confirmed !== compactHistory || claimed.has(predicted)) continue;
        const replacement = compactToolText(message);
        if (!replacement) continue;
        const rawText = message.content
          .flatMap((block) => (block.type === 'text' ? [block.text] : []))
          .join('\n');
        const slot = results[predicted];
        if (!slot?.matchesText(rawText)) continue;
        claimed.add(predicted);
        if (!slot.setText(replacement)) continue;
        tokens = count();
        if (tokens <= hardLine) return tokens;
      }
    }
    return tokens;
  }

  async registerExtension(api: ExtensionAPI) {
    this.api = api;
    this.estimateAssembledWireTokens = await loadWireEstimator(this.model.api);
    const { shortHash } = await import('@earendil-works/pi-ai/utils/hash');
    this.pi = await import('@earendil-works/pi-ai');
    const { getCurrentSystemMessage, getSystemMessageText, toToolDeclaration } = this.pi;
    const activeTools = () => {
      const tools = this.session.agent.state.tools.map(toToolDeclaration);
      if (this.smallWindow) shortenToolDeclarations(tools);
      return tools;
    };
    const { descriptors } = await this.discoverMcp({ waitForDiscovery: true });
    const initial = planToolSearch(descriptors, this.modelContext, { ptcActive: this.ptcActive });
    for (const { definition } of initial.inlineTools) this.register(definition);
    this.registerDeferred(initial.deferredTools);
    api.on('before_agent_start', async (event, ctx) => {
      this.applyReadyCompaction();
      this.resetToolBudget();
      const current = await this.discoverMcp({ waitForDiscovery: false });
      const turn = this.plan(current.descriptors, event.systemPromptOptions);
      this.baseSystemPrompt = this.renderBasePrompt(event);
      if (this.session.messages.length) {
        const systemPrompt = [
          this.baseSystemPrompt,
          projectContext(turn.agentsFiles),
          turn.skillCatalog,
        ]
          .filter(Boolean)
          .join('\n\n');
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
      const system = getCurrentSystemMessage(messages);
      const turn = this.turn;
      if (!system || !turn) return;
      let basePrompt: string | undefined;
      if (system.sections) {
        const sections = system.sections;
        sections.docs = null;
        if (this.smallWindow) delete sections.tools;
        const preamble = this.options.getSystemPreamble();
        if (preamble) sections.preamble = preamble;
        // 压缩后的第一次续写仍可能带着旧窗口的系统段落。
        delete sections.project_context;
        delete sections.available_skills;
        basePrompt = getSystemMessageText(system);
        if (turn.agentsFiles.length) sections.project_context = projectContext(turn.agentsFiles);
        if (turn.skillCatalog) sections.available_skills = turn.skillCatalog;
      }
      const tools = activeTools();
      system.toolsAdded = tools;
      const systemPrompt = getSystemMessageText(system);
      this.baseSystemPrompt = basePrompt ?? systemPrompt;
      const nonSystemMessages = messages.filter((message) => message.role !== 'system');
      this.lastRequest = {
        systemPrompt,
        tools,
        pendingMessages: nonSystemMessages,
      };
      return { messages: [system, ...nonSystemMessages] };
    });
    api.on('before_provider_request', ({ payload }) => {
      this.resetToolBudget();
      if (!this.lastRequest) return;
      const { pendingMessages } = this.lastRequest;
      const fit = () =>
        pendingMessages
          ? this.fitToolResults(pendingMessages, payload, shortHash)
          : estimatePayloadTokens(payload);
      const fitted = fit();
      this.lastRequest.inputTokens =
        isJsonObject(payload) && reconcileOutputTokens(payload, this.model, fitted)
          ? fit()
          : fitted;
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
      for (const block of message.content) {
        if (block.type !== 'toolCall') continue;
        this.pendingToolResults++;
        // 回复中已有一次编号，结果的 tool_call_id 还要再发送一次。
        this.turnOutputTokens += estimatePayloadTokens({
          role: 'tool',
          tool_call_id: block.id,
          content: '',
        });
      }
      if (this.pendingToolResults) this.turnOutputTokens += estimatePayloadTokens(message.content);
      if (this.turn)
        this.window.confirmResponse(this.turn.planId, {
          stopReason: message.stopReason,
          contentLength: message.content.length,
        });
    });
    // Pi 逐个准备内置工具。参数校验失败时会跳过 tool_call，直接发出 tool_execution_end。
    let currentPreCallError: { id: string; reason: string } | undefined;
    api.on('tool_execution_start', ({ toolCallId, toolName, args }) => {
      currentPreCallError = undefined;
      if (!BUILTIN_TOOL_NAMES.includes(toolName)) return;
      try {
        assertSafeJsonNumbers(args);
      } catch (error) {
        currentPreCallError = { id: toolCallId, reason: errorMessage(error) };
      }
    });
    api.on('tool_execution_end', () => {
      currentPreCallError = undefined;
    });
    api.on('tool_call', ({ toolCallId, toolName, input }) => {
      const check = currentPreCallError;
      currentPreCallError = undefined;
      if (check?.id === toolCallId) return { block: true, reason: check.reason };
      try {
        assertSafeJsonNumbers(input);
      } catch (error) {
        return { block: true, reason: errorMessage(error) };
      }
      if (!MINIMAL_TOOLS.has(toolName) && this.options.getDisabledTools().has(toolName))
        return { block: true, reason: `Tool "${toolName}" is unavailable.` };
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
        return { block: true, reason: `Skill "${requirement.name}" is unavailable.` };
    });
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
        this.estimateAssembledWireTokens = await loadWireEstimator(model.api);
      this.model = model;
      this.session.settingsManager.applyOverrides({ compaction: this.compactionSettings });
      this.reset('model');
    });
  }

  async bind(session: AgentSession) {
    this.session = session;
    const names = new Set([...BUILTIN_TOOL_NAMES, ...this.customTools.map((tool) => tool.name)]);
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
    current: { systemPrompt: string; tools: Tool[] },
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
    const projected = this.project([...messages, incoming], true).map(shortenPreview);
    const beforeWireTokens = await this.measureRealWireTokens(current, projected);
    if (beforeWireTokens <= budgets.hardLine) return;

    const { entries } = sessionManager.buildSessionProjection();
    const boundaries: number[] = [];
    let ordinaryCount = 0;
    let summaryCount = 0;
    for (const [index, { sourceEntry }] of entries.entries()) {
      if (sourceEntry.type === 'compaction' || sourceEntry.type === 'branch_summary') {
        summaryCount++;
        continue;
      }
      if (sourceEntry.type !== 'message' || sourceEntry.message.role === 'system') continue;
      const { role } = sourceEntry.message;
      const priorItems = ordinaryCount + summaryCount;
      if (priorItems >= 2 && (role === 'user' || role === 'assistant')) boundaries.push(index);
      ordinaryCount++;
    }
    if (ordinaryCount === 0 || ordinaryCount + summaryCount < 2) return;
    boundaries.push(entries.length);
    const next = this.nextWindow(descriptors, event);
    const measure = (summary: string, kept: number) =>
      this.measureRealWireTokens(next, [
        summaryMessage(summary, 0),
        ...next.messages,
        ...this.projectTail(entries.slice(kept)).map(shortenPreview),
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
        // 切点前移后必须重新摘要，否则新覆盖的消息会从模型上下文消失。
        cut = await findCut(cut + 1, summary, budgets.hardLine);
        continue;
      }
      if (afterWireTokens > budgets.hardLine) {
        const room = budgets.hardLine - overhead;
        const appendix = appendHostContextAppendix('', {
          ...this.hostContext(branch),
          recentUserRequests: [],
          maxAppendixTokens: Math.min(appendixTokenBudget(budgets), Math.floor(room / 2)),
        });
        const body = sliceTextTokens(
          result.body,
          room - estimateJsonTextTokens(appendix),
          'head',
          estimateJsonTextTokens,
        ).trim();
        if (!body) return;
        summary = body + appendix;
        afterWireTokens = await measure(summary, kept);
      }
      if (afterWireTokens > budgets.hardLine || afterWireTokens >= beforeWireTokens) return;
      const tokensBefore = await this.measureRealWireTokens(current, projected.slice(0, -1));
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
        const {
          summaryWithAppendix: summary,
          firstKeptEntryId,
          tokensBefore,
          estimatedTokensAfter,
          usage,
        } = ready.artifact;
        return {
          summary,
          firstKeptEntryId,
          tokensBefore,
          estimatedTokensAfter,
          usage,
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

  private renderBasePrompt(
    event: BeforeAgentStartEvent,
    selectedTools = event.systemPromptOptions.selectedTools,
  ) {
    const options = event.systemPromptOptions;
    const previous = {
      selectedTools: options.selectedTools,
      contextFiles: options.contextFiles,
      sections: options.sections,
    };
    // Pi 自动生成 docs 和 tools，删掉自定义同名段落仍然会渲染它们。
    try {
      options.selectedTools = selectedTools;
      options.contextFiles = [];
      options.sections = { ...options.sections };
      delete options.sections.available_skills;
      let base = event.systemPrompt;
      if (options.forceSystemPrompt !== undefined || options.customPrompt) return base;
      base = base.replace(/\n\n<docs>\n[\s\S]*?\n<\/docs>/, '');
      const preamble = this.options.getSystemPreamble();
      if (preamble) base = base.replace(/^[\s\S]*?(?=\n\n<tools>\n)/, () => preamble);
      if (this.smallWindow) base = base.replace(/\n\n<tools>\n[\s\S]*?\n<\/tools>/, '');
      return base;
    } finally {
      Object.assign(options, previous);
    }
  }

  private nextWindow(descriptors: HarnessToolDescriptor[], event?: BeforeAgentStartEvent) {
    const { plan, gateways } = this.planWindowTools(descriptors);
    const tools = [...plan.inlineTools.map(({ definition }) => definition), ...gateways]
      .filter((tool) => tool.exposure !== 'hidden')
      .map(this.pi.toToolDeclaration);
    if (this.smallWindow) shortenToolDeclarations(tools);
    const base = event
      ? this.renderBasePrompt(
          event,
          tools.map(({ name }) => name),
        )
      : (this.baseSystemPrompt ?? this.session.systemPrompt);
    const systemPrompt = [
      base,
      projectContext(this.options.getAgentsFiles()),
      buildSkillCatalog(this.options.getLiveSkills(), this.model.contextWindow).rendered,
    ]
      .filter(Boolean)
      .join('\n\n');
    const catalog = renderDeferredToolCatalog(plan.deferredTools);
    const messages: AgentMessage[] = catalog
      ? [{ role: 'user', content: catalog, timestamp: 0 }]
      : [];
    return { systemPrompt, tools, messages };
  }

  private async measureRealWireTokens(
    prefix: { systemPrompt: string; tools: Tool[] },
    messages: AgentMessage[],
  ): Promise<number> {
    const { agent, modelRuntime, sessionId, thinkingLevel, settingsManager } = this.session;
    const provider = modelRuntime.getProvider(this.model.provider);
    if (!provider) return this.wireTokens(prefix, messages);
    const history = await agent.convertToLlm(
      messages.filter((message) => message.role !== 'system'),
    );
    const context = this.pi.normalizeContext({ ...prefix, messages: history });
    // 直接让 Pi 组装请求，跳过凭据解析，在任何网络操作之前停下。
    const stop = new Error('Payload measured');
    let captured: unknown;
    const stream = provider.streamSimple(this.model, context, {
      reasoning: thinkingLevel === 'off' ? undefined : thinkingLevel,
      thinkingBudgets: settingsManager.getThinkingBudgets(),
      sessionId,
      transport: 'sse',
      disableContinuation: true,
      maxRetries: 0,
      apiKey: 'measure-key',
      fetch: () => Promise.reject(stop),
      onPayload(payload) {
        captured = payload;
        throw stop;
      },
    });
    await stream.result().catch(() => undefined);
    if (captured === undefined) return this.wireTokens(prefix, messages);
    const tokens = estimatePayloadTokens(captured);
    return isJsonObject(captured) && reconcileOutputTokens(captured, this.model, tokens)
      ? estimatePayloadTokens(captured)
      : tokens;
  }

  private wireTokens(prefix: { systemPrompt: string; tools: Tool[] }, messages: AgentMessage[]) {
    return this.estimateAssembledWireTokens({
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
    this.lastMcpDescriptors = connectedMcpTools().descriptors;
    const next = this.nextWindow(this.lastMcpDescriptors);
    return {
      hostContext: this.hostContext(entries),
      measureAdoptedTokens: (summary, tailEntries) => {
        const projection = this.options.sessionManager.buildSessionProjection();
        const tail = this.projectTail(projection.entries.slice(-tailEntries.length));
        return this.wireTokens(next, [summaryMessage(summary, 0), ...next.messages, ...tail]);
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
