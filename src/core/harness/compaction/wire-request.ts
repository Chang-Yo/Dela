import type { AgentMessage, ThinkingLevel } from '@earendil-works/pi-agent-core';
import type {
  Api,
  AssistantMessage,
  ImageContent,
  Model,
  TextContent,
  ThinkingBudgets,
  Tool,
  ToolResultMessage,
} from '@earendil-works/pi-ai';
import type { AgentSession, BeforeAgentStartEvent } from '@earendil-works/pi-coding-agent';
import { isJsonObject, type JsonObject } from '../../config-files';
import {
  computeCompactionBudgets,
  estimatePayloadTokens,
  RESERVE_TOKENS,
  SAFETY_MARGIN_TOKENS,
} from './budget';
import { externalizedReadId } from './output-externalizer';

type Pi = typeof import('@earendil-works/pi-ai');
type PromptOptions = BeforeAgentStartEvent['systemPromptOptions'];

interface WindowPrompt {
  agentsFiles: PromptOptions['contextFiles'];
  skillCatalog: string;
}

interface PromptSettings {
  pi: Pi;
  smallWindow: boolean;
  getSystemPreamble(): string | undefined;
}

export interface RequestPrefix {
  systemPrompt: string;
  tools: Tool[];
}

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

export function applyWindowPrompt(
  prompt: PromptOptions,
  { id, name, provider }: Model<Api>,
  names: string[],
  turn: WindowPrompt,
) {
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

export function renderBasePrompt(
  event: BeforeAgentStartEvent,
  { smallWindow, getSystemPreamble }: PromptSettings,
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
    const preamble = getSystemPreamble();
    if (preamble) base = base.replace(/^[\s\S]*?(?=\n\n<tools>\n)/, () => preamble);
    if (smallWindow) base = base.replace(/\n\n<tools>\n[\s\S]*?\n<\/tools>/, '');
    return base;
  } finally {
    Object.assign(options, previous);
  }
}

function projectContext(files: WindowPrompt['agentsFiles']) {
  if (!files.length) return '';
  const instructions = files.map(
    ({ path, content }) =>
      `<project_instructions path="${path}">\n${content}\n</project_instructions>`,
  );
  return `<project_context>\nProject-specific instructions and guidelines:\n\n${instructions.join('\n\n')}\n</project_context>`;
}

export function windowSystemPrompt(base: string, { agentsFiles, skillCatalog }: WindowPrompt) {
  return [base, projectContext(agentsFiles), skillCatalog].filter(Boolean).join('\n\n');
}

export function prepareContext(
  messages: AgentMessage[],
  turn: WindowPrompt,
  { pi, smallWindow, getSystemPreamble }: PromptSettings,
  activeTools: () => Tool[],
) {
  const system = pi.getCurrentSystemMessage(messages);
  if (!system) return;
  let basePrompt: string | undefined;
  if (system.sections) {
    const sections = system.sections;
    sections.docs = null;
    if (smallWindow) delete sections.tools;
    const preamble = getSystemPreamble();
    if (preamble) sections.preamble = preamble;
    // 压缩后的第一次续写仍可能带着旧窗口的系统段落。
    delete sections.project_context;
    delete sections.available_skills;
    basePrompt = pi.getSystemMessageText(system);
    if (turn.agentsFiles.length) sections.project_context = projectContext(turn.agentsFiles);
    if (turn.skillCatalog) sections.available_skills = turn.skillCatalog;
  }
  const tools = activeTools();
  system.toolsAdded = tools;
  const systemPrompt = pi.getSystemMessageText(system);
  const pendingMessages = messages.filter((message) => message.role !== 'system');
  return {
    basePrompt: basePrompt ?? systemPrompt,
    request: { systemPrompt, tools, pendingMessages },
    messages: [system, ...pendingMessages],
  };
}

export function toolDeclarations(tools: readonly Tool[], { pi, smallWindow }: PromptSettings) {
  const declarations = tools.map(pi.toToolDeclaration);
  if (smallWindow) shortenToolDeclarations(declarations);
  return declarations;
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

function compactToolText(message: ToolResultMessage) {
  if (!isJsonObject(message.details)) return;
  const { budgetNotice, externalizedOutput } = message.details;
  if (isJsonObject(budgetNotice))
    return JSON.stringify({ budgetExhausted: true, nextOffset: budgetNotice.nextOffset });
  if (isJsonObject(externalizedOutput) && externalizedOutput.complete !== false)
    return `[Externalized; session_read ${externalizedReadId(message.toolCallId, externalizedOutput.contentSha256)}]`;
}

function toolResultText(message: ToolResultMessage) {
  return message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n');
}

export function shortenPreview(message: AgentMessage): AgentMessage {
  if (message.role !== 'toolResult') return message;
  const stub = compactToolText(message);
  if (!stub) return message;
  if (estimatePayloadTokens(stub) >= estimatePayloadTokens(toolResultText(message))) return message;
  const images = message.content.filter((block) => block.type === 'image');
  return { ...message, content: [{ type: 'text', text: stub }, ...images] };
}

export function fitSummaryRequest(payload: unknown, model: Model<Api>, maxOutputTokens: number) {
  if (isJsonObject(payload))
    reconcileOutputTokens(payload, model, estimatePayloadTokens(payload), maxOutputTokens);
  return payload;
}

export function estimateToolCallTokens(message: AssistantMessage, pending: number) {
  let tokens = 0;
  for (const block of message.content) {
    if (block.type !== 'toolCall') continue;
    pending++;
    // 回复中已有一次编号，结果的 tool_call_id 还要再发送一次。
    tokens += estimatePayloadTokens({ role: 'tool', tool_call_id: block.id, content: '' });
  }
  if (pending) tokens += estimatePayloadTokens(message.content);
  return { pending, tokens };
}

interface ToolResultFit {
  pendingMessages?: readonly AgentMessage[];
  confirmedMessages: number;
  hardLine: number;
  shortHash: (id: string) => string;
}

export function fitRequest(payload: unknown, model: Model<Api>, history?: ToolResultFit) {
  function fit() {
    let tokens = estimatePayloadTokens(payload);
    if (!history || tokens <= history.hardLine || !isJsonObject(payload)) return tokens;
    for (const { slot, replacement } of fitWireToolResults(payload, model, history)) {
      if (!slot.setText(replacement)) continue;
      tokens = estimatePayloadTokens(payload);
      if (tokens <= history.hardLine) break;
    }
    return tokens;
  }
  const tokens = fit();
  return isJsonObject(payload) && reconcileOutputTokens(payload, model, tokens) ? fit() : tokens;
}

function* fitWireToolResults(
  payload: JsonObject,
  model: Model<Api>,
  { pendingMessages, confirmedMessages, shortHash }: ToolResultFit,
) {
  if (!pendingMessages) return;
  const { calls, results } = wireToolResults(payload);
  if (!results.length) return;
  const allowedProviders = responsesToolCallProviders(model.api);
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
  for (const [index, message] of pendingMessages.entries()) {
    if (message.role === 'assistant') {
      flushOrphans();
      if (message.stopReason === 'error' || message.stopReason === 'aborted') continue;
      const foreign = message.provider !== model.provider || message.api !== model.api;
      const sameModel = !foreign && message.model === model.id;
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
          if (item !== undefined && allowedProviders.has(model.provider)) {
            const normalized = foreign ? 'fc_' + shortHash(item) : normalizePart(item);
            effectiveId +=
              '|' + (normalized.startsWith('fc_') ? normalized : normalizePart('fc_' + normalized));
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

  // 已确认的前缀可复用模型缓存，缩短新增结果仍超限时才改动它。
  const claimed = new Set<number>();
  for (const compactHistory of [false, true]) {
    for (const { index, message, wireIndex: predicted } of toolResults) {
      const confirmed = index < confirmedMessages;
      if (confirmed !== compactHistory || claimed.has(predicted)) continue;
      const replacement = compactToolText(message);
      if (!replacement) continue;
      const slot = results[predicted];
      if (!slot?.matchesText(toolResultText(message))) continue;
      claimed.add(predicted);
      yield { slot, replacement };
    }
  }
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

export async function measureStreamWireTokens(
  session: AgentSession,
  model: Model<Api>,
  pi: Pi,
  prefix: RequestPrefix,
  messages: AgentMessage[],
) {
  const { agent, modelRuntime, sessionId, thinkingLevel, settingsManager } = session;
  const provider = modelRuntime.getProvider(model.provider);
  if (!provider) return;
  const history = await agent.convertToLlm(messages.filter((message) => message.role !== 'system'));
  const context = pi.normalizeContext({ ...prefix, messages: history });
  // 测量只需要 Pi 组装好的请求体，跳过凭据解析并在发送前停下。
  const stop = new Error('Payload measured');
  let captured: unknown;
  const stream = provider.streamSimple(model, context, {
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
  if (captured !== undefined) return fitRequest(captured, model);
}

export function responsesToolCallProviders(api: string) {
  const providers = new Set(['openai', 'openai-codex', 'opencode']);
  if (api === 'azure-openai-responses') providers.add('azure');
  return providers;
}

interface WireInput {
  model: Model<Api>;
  systemPrompt: string;
  tools: readonly Tool[];
  messages: readonly AgentMessage[];
  sessionId?: string;
  thinkingLevel?: ThinkingLevel;
  thinkingBudgets?: ThinkingBudgets;
}

// Pi 在 Anthropic 不接受某个关键字时回退到普通工具声明。
const unsupportedAnthropicKeywords = new Set([
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'maxItems',
  'uniqueItems',
  'minContains',
  'maxContains',
  'minProperties',
  'maxProperties',
]);
const anthropicFormats = new Set([
  'date-time',
  'time',
  'date',
  'duration',
  'email',
  'hostname',
  'uri',
  'ipv4',
  'ipv6',
  'uuid',
]);
function unsupportedAnthropicKeyword(key: string, value: unknown) {
  if (key === 'minItems') return value !== 0 && value !== 1;
  if (key === 'format') return typeof value !== 'string' || !anthropicFormats.has(value);
  return unsupportedAnthropicKeywords.has(key);
}

// 桌面主进程以 CommonJS 加载，Pi 只提供 ESM。按当前接口加载一次，复用 Pi 的历史转换。
export async function loadWireEstimator(api: Api) {
  const { convertToLlm } = await import('@earendil-works/pi-coding-agent');
  const { normalizeContext, clampThinkingLevel } = await import('@earendil-works/pi-ai');
  const {
    resolveJsonSchemaStrictSampling,
    getJsonSchemaToolParameters,
    prefersJsonSchemaStrictSampling,
  } = await import('@earendil-works/pi-ai/api/constrained-sampling');
  const { hasExceededStrictToolLimits } =
    await import('@earendil-works/pi-ai/api/strict-tool-limits');
  const { adjustMaxTokensForThinking, clampMaxTokensToContext, clampThinkingBudgetToAnswerRoom } =
    await import('@earendil-works/pi-ai/api/simple-options');
  const { clampOpenAIPromptCacheKey } =
    await import('@earendil-works/pi-ai/api/openai-prompt-cache');
  const { sanitizeSurrogates } = await import('@earendil-works/pi-ai/utils/sanitize-unicode');
  const google =
    api === 'google-generative-ai' || api === 'google-vertex'
      ? await import('@earendil-works/pi-ai/api/google-shared')
      : undefined;
  const responses =
    api === 'openai-responses' ||
    api === 'azure-openai-responses' ||
    api === 'openai-codex-responses'
      ? await import('@earendil-works/pi-ai/api/openai-responses-shared')
      : undefined;
  const anthropic =
    api === 'anthropic-messages'
      ? await import('@earendil-works/pi-ai/api/transform-messages')
      : undefined;
  const completions =
    api === 'openai-completions'
      ? await import('@earendil-works/pi-ai/api/openai-completions')
      : undefined;

  return function estimateAssembledWireTokens({
    model,
    systemPrompt,
    tools,
    messages,
    sessionId,
    thinkingLevel = 'off',
    thinkingBudgets,
  }: WireInput): number {
    const history = convertToLlm(messages.filter((message) => message.role !== 'system'));
    const declarations = tools.slice();
    const context = normalizeContext({ systemPrompt, tools: declarations, messages: history });
    const base = { model: model.id, stream: true };
    const level = thinkingLevel === 'off' ? 'off' : clampThinkingLevel(model, thinkingLevel);
    const effort = level === 'off' ? undefined : (model.thinkingLevelMap?.[level] ?? level);
    if (google) {
      const target = model as Model<'google-generative-ai' | 'google-vertex'>;
      const strict = google.supportsGoogleStrictToolSampling(target);
      const mode = google.resolveGoogleFunctionCallingMode(declarations, undefined, strict);
      let thinkingConfig;
      if (model.reasoning && level !== 'off') {
        const resolved = google.resolveGoogleThinkingLevel(target, level);
        thinkingConfig = google.usesGoogleThinkingLevel(target)
          ? { includeThoughts: true, thinkingLevel: google.toGoogleThinkingLevel(resolved) }
          : {
              includeThoughts: true,
              thinkingBudget: google.getGoogleBudget(target, resolved, thinkingBudgets),
            };
      } else if (model.reasoning) thinkingConfig = google.getDisabledGoogleThinkingConfig(target);
      return estimatePayloadTokens({
        model: model.id,
        contents: google.convertMessages(target, context),
        config: {
          systemInstruction: systemPrompt ? sanitizeSurrogates(systemPrompt) : undefined,
          tools: google.convertTools(declarations, false, strict),
          toolConfig: mode ? { functionCallingConfig: { mode } } : undefined,
          maxOutputTokens: model.maxTokens,
          thinkingConfig,
        },
      });
    }
    if (responses) {
      const { compat } = model as Model<'openai-responses'>;
      const configurationUpdateEffort = compat?.supportsMidConvoEffort ? effort : undefined;
      const { input, requestTools } = responses.prepareResponsesPrompt(
        model,
        context,
        responsesToolCallProviders(api),
        {
          configurationUpdateEffort,
          supportsMidConvoSystemMessages: compat?.supportsMidConvoSystemMessages,
          supportsAdditionalTools: compat?.supportsAdditionalTools,
          supportsToolSearch: compat?.supportsToolSearch,
          toolOptions: {
            supportsStrictMode: compat?.supportsStrictMode ?? api === 'azure-openai-responses',
            supportsOpenAIGrammarTools: compat?.supportsOpenAIGrammarTools,
          },
        },
      );
      return estimatePayloadTokens({
        ...base,
        input,
        store: false,
        prompt_cache_key:
          compat?.promptCacheKeyMode === 'disabled'
            ? undefined
            : clampOpenAIPromptCacheKey(sessionId),
        reasoning: effort
          ? { effort: configurationUpdateEffort ? 'medium' : effort, summary: 'auto' }
          : model.reasoning &&
              model.provider !== 'github-copilot' &&
              model.thinkingLevelMap?.off !== null
            ? { effort: model.thinkingLevelMap?.off ?? 'none' }
            : undefined,
        include:
          effort || (model.reasoning && model.provider === 'xai')
            ? ['reasoning.encrypted_content']
            : undefined,
        tools: requestTools.length ? requestTools : undefined,
        max_output_tokens:
          compat?.supportsMaxOutputTokens === false ? undefined : Math.max(16, model.maxTokens),
      });
    }
    if (completions) {
      const target = model as Model<'openai-completions'>;
      const compat = target.compat ?? {};
      const supportsStrict = compat.supportsStrictMode ?? false;
      const openRouter =
        compat.thinkingFormat === undefined
          ? model.provider === 'openrouter' || model.baseUrl.includes('openrouter.ai')
          : compat.thinkingFormat === 'openrouter';
      const cacheKey =
        compat.promptCacheKeyMode === 'enabled' ||
        (compat.promptCacheKeyMode !== 'disabled' && model.baseUrl.includes('api.openai.com'));
      return estimatePayloadTokens({
        ...base,
        prompt_cache_key: cacheKey ? clampOpenAIPromptCacheKey(sessionId) : undefined,
        reasoning_effort:
          model.reasoning && !openRouter && compat.supportsReasoningEffort !== false
            ? (effort ?? model.thinkingLevelMap?.off ?? undefined)
            : undefined,
        reasoning:
          model.reasoning && openRouter && (effort || model.thinkingLevelMap?.off !== null)
            ? { effort: effort ?? model.thinkingLevelMap?.off ?? 'none' }
            : undefined,
        messages: completions.convertMessages(
          target,
          context,
          compat as Parameters<typeof completions.convertMessages>[2],
        ),
        stream_options:
          compat.supportsUsageInStreaming === false ? undefined : { include_usage: true },
        store: compat.supportsStore === false ? undefined : false,
        [compat.maxTokensField ?? 'max_completion_tokens']: model.maxTokens,
        tools: tools.length
          ? tools.map((tool) => {
              const strict = resolveJsonSchemaStrictSampling(tool, supportsStrict);
              return {
                type: 'function',
                function: {
                  name: tool.name,
                  description: tool.description,
                  parameters: getJsonSchemaToolParameters(tool, strict),
                  strict: supportsStrict ? (strict ?? false) : undefined,
                },
              };
            })
          : undefined,
      });
    }
    if (anthropic) {
      const { compat } = model as Model<'anthropic-messages'>;
      const disablePreferredStrict = hasExceededStrictToolLimits(sessionId);
      let thinking;
      let outputConfig;
      if (model.reasoning && thinkingLevel !== 'off') {
        const display = 'summarized';
        if (compat?.forceAdaptiveThinking) {
          thinking = { type: 'adaptive', display };
          const fallback =
            thinkingLevel === 'medium'
              ? 'medium'
              : thinkingLevel === 'minimal' || thinkingLevel === 'low'
                ? 'low'
                : 'high';
          outputConfig = { effort: model.thinkingLevelMap?.[thinkingLevel] ?? fallback };
        } else {
          const max = clampMaxTokensToContext(model, context, model.maxTokens);
          const { thinkingBudget } = adjustMaxTokensForThinking(
            max,
            model.maxTokens,
            thinkingLevel,
            thinkingBudgets,
          );
          thinking = {
            type: 'enabled',
            budget_tokens: clampThinkingBudgetToAnswerRoom(thinkingBudget, max) || 1024,
            display,
          };
        }
      } else if (model.reasoning && model.thinkingLevelMap?.off !== null) {
        thinking = { type: 'disabled' };
      }
      const conversation = anthropic.transformMessages(history, model, (id) =>
        id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64),
      );
      const cache = { type: 'ephemeral' };
      const block = (item: TextContent | ImageContent) =>
        item.type === 'image'
          ? {
              type: 'image',
              source: { type: 'base64', media_type: item.mimeType, data: item.data },
            }
          : { type: 'text', text: sanitizeSurrogates(item.text) };
      const sent: { role: string; content: string | object[] }[] = [];
      for (let i = 0; i < conversation.length; i++) {
        const message = conversation[i]!;
        if (message.role === 'user') {
          const content =
            typeof message.content === 'string'
              ? sanitizeSurrogates(message.content)
              : message.content.map(block);
          sent.push({ role: 'user', content });
        } else if (message.role === 'assistant') {
          const content = message.content.map((item) => {
            if (item.type === 'toolCall')
              return { type: 'tool_use', id: item.id, name: item.name, input: item.arguments };
            if (item.type === 'text') return block(item);
            if (item.redacted) return { type: 'redacted_thinking', data: item.thinkingSignature };
            return item.thinkingSignature
              ? { type: 'thinking', thinking: item.thinking, signature: item.thinkingSignature }
              : { type: 'text', text: item.thinking };
          });
          if (content.length) sent.push({ role: 'assistant', content });
        } else if (message.role === 'toolResult') {
          const results = [];
          const images = [];
          for (; i < conversation.length; i++) {
            const result = conversation[i]!;
            if (result.role !== 'toolResult') break;
            const split = anthropic.splitErrorToolResultImages(result);
            if (split)
              images.push({ type: 'text', text: split.caption }, ...split.images.map(block));
            const parts = split?.content ?? result.content;
            const content = parts.some((part) => part.type === 'image')
              ? parts.map(block)
              : sanitizeSurrogates(
                  parts.map((part) => (part.type === 'text' ? part.text : '')).join('\n'),
                );
            results.push({
              type: 'tool_result',
              tool_use_id: result.toolCallId,
              content,
              is_error: result.isError,
            });
          }
          i--;
          sent.push({ role: 'user', content: [...results, ...images] });
        }
      }
      const last = sent.at(-1);
      if (last?.role === 'user') {
        if (typeof last.content === 'string') last.content = [{ type: 'text', text: last.content }];
        const end = last.content.length - 1;
        if (end >= 0) last.content[end] = { ...last.content[end], cache_control: cache };
      }
      return estimatePayloadTokens({
        ...base,
        messages: sent,
        max_tokens: model.maxTokens,
        thinking,
        output_config: outputConfig,
        system: systemPrompt
          ? [{ type: 'text', text: sanitizeSurrogates(systemPrompt), cache_control: cache }]
          : undefined,
        tools: declarations.length
          ? declarations.map((tool, index) => {
              const strict =
                disablePreferredStrict && prefersJsonSchemaStrictSampling(tool)
                  ? undefined
                  : resolveJsonSchemaStrictSampling(
                      tool,
                      compat?.supportsStrictTools ?? false,
                      unsupportedAnthropicKeyword,
                    );
              const schema = getJsonSchemaToolParameters(tool, strict) as Record<string, unknown>;
              return {
                name: tool.name,
                description: tool.description,
                eager_input_streaming:
                  compat?.supportsEagerToolInputStreaming === false ? undefined : true,
                strict,
                input_schema: {
                  ...(strict && schema),
                  type: 'object',
                  properties: schema.properties ?? {},
                  required: schema.required ?? [],
                  additionalProperties: schema.additionalProperties,
                  $schema: schema.$schema,
                  $defs: schema.$defs,
                  definitions: schema.definitions,
                },
                cache_control:
                  index === declarations.length - 1 && compat?.supportsCacheControlOnTools !== false
                    ? cache
                    : undefined,
              };
            })
          : undefined,
      });
    }
    return estimatePayloadTokens({
      systemPrompt,
      tools,
      messages: history.map(({ role, content }) => ({ role, content })),
    });
  };
}
