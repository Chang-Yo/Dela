import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { Api, ImageContent, Model, TextContent, Tool } from '@earendil-works/pi-ai';
import { isJsonObject } from '../../config-files';
import type { CompactionBudgets } from '../contracts';
import { estimateTextTokens } from '../token-estimate';

export const RESERVE_TOKENS = 16_384;
export const SAFETY_MARGIN_TOKENS = 2_048;
export const TOOL_RESULT_SOFT_WATERMARK_BYTES = 256 * 1024;

export function computeCompactionBudgets(
  contextWindow: number,
  maxOutputTokens?: number,
): CompactionBudgets {
  const window = Math.max(4_096, Math.floor(contextWindow));
  const output = Math.floor(maxOutputTokens && maxOutputTokens > 0 ? maxOutputTokens : window / 4);
  const providerInputLimit =
    window > RESERVE_TOKENS + SAFETY_MARGIN_TOKENS
      ? Math.min(
          Math.floor(0.95 * window),
          window - RESERVE_TOKENS,
          window - Math.min(output, RESERVE_TOKENS) - SAFETY_MARGIN_TOKENS,
        )
      : Math.floor(0.85 * window);
  const lMax = window - Math.min(output, Math.floor(window / 4));
  const softLine = Math.floor(0.6 * lMax);
  const hardLine = Math.min(providerInputLimit, Math.max(1, Math.floor(0.95 * lMax)));
  const rebuildBudget = Math.min(Math.floor(0.2 * softLine), 25_000);
  return {
    contextWindow: window,
    maxOutputTokens: output,
    providerInputLimit,
    lMax,
    softLine,
    hardLine,
    maxToolOutputTokens: Math.max(800, Math.floor(hardLine * 0.25)),
    rebuildBudget,
    summaryBudget: Math.floor(0.3 * rebuildBudget),
    keepRecentTokens: Math.min(20_000, Math.max(2_000, Math.floor(0.22 * softLine))),
  };
}

export function estimatePayloadTokens(value: unknown): number {
  // Gemini 的钩子收到 SDK 参数，模型名和本地控制选项不会写入请求正文。
  if (
    isJsonObject(value) &&
    typeof value.model === 'string' &&
    Array.isArray(value.contents) &&
    isJsonObject(value.config)
  ) {
    const {
      systemInstruction,
      tools,
      toolConfig,
      safetySettings,
      cachedContent,
      labels,
      automaticContinuation: _continuation,
      abortSignal: _signal,
      httpOptions: _http,
      ...generationConfig
    } = value.config;
    value = {
      contents: value.contents,
      systemInstruction:
        typeof systemInstruction === 'string'
          ? { role: 'user', parts: [{ text: systemInstruction }] }
          : systemInstruction,
      tools,
      toolConfig,
      safetySettings,
      cachedContent,
      labels,
      generationConfig,
    };
  }
  let images = 0;
  const text = JSON.stringify(value, (_key, item: unknown) => {
    if (!isJsonObject(item)) return item;
    if (item.type === 'image') {
      if (typeof item.data === 'string' && item.data.length > 0) {
        images++;
        return { ...item, data: '' };
      }
      const source = item.source;
      if (
        isJsonObject(source) &&
        source.type === 'base64' &&
        typeof source.data === 'string' &&
        source.data.length > 0
      ) {
        images++;
        return { ...item, source: { ...source, data: '' } };
      }
    }
    const image = isJsonObject(item.image_url) ? item.image_url : undefined;
    const url = image ? image.url : item.image_url;
    if (typeof url === 'string' && url.startsWith('data:')) {
      if (item.type === 'image_url' && image) {
        images++;
        return { ...item, image_url: { ...image, url: '' } };
      }
      if (item.type === 'input_image') {
        images++;
        return { ...item, image_url: '' };
      }
    }
    for (const key of ['inlineData', 'inline_data']) {
      const inline = item[key];
      if (isJsonObject(inline) && typeof inline.data === 'string' && inline.data.length > 0) {
        images++;
        return { ...item, [key]: { ...inline, data: '' } };
      }
    }
    return item;
  });
  return estimateTextTokens(text ?? '') + images * 1_200;
}

export const estimateMessageTokens = (message: AgentMessage) => estimatePayloadTokens(message);

export function responsesToolCallProviders(api: string) {
  const providers = new Set(['openai', 'openai-codex', 'opencode']);
  if (api === 'azure-openai-responses') providers.add('azure');
  return providers;
}

interface WireInput {
  model: {
    id: string;
    api: string;
    provider: string;
    maxTokens: number;
    input?: readonly string[];
  };
  systemPrompt: string;
  tools: readonly { name: string; description: string; parameters: unknown }[];
  messages: readonly AgentMessage[];
  sessionId?: string;
}

// 桌面主进程以 CommonJS 加载，Pi 只提供 ESM。按当前接口加载一次，复用 Pi 的历史转换。
export async function loadWireEstimator(api: Api) {
  const { convertToLlm } = await import('@earendil-works/pi-coding-agent');
  const { normalizeContext } = await import('@earendil-works/pi-ai');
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
    model: targetModel,
    systemPrompt,
    tools,
    messages,
    sessionId,
  }: WireInput): number {
    const model = { ...targetModel, input: targetModel.input ?? ['text'] } as Model<Api>;
    const history = convertToLlm(messages.filter((message) => message.role !== 'system'));
    const declarations = tools.slice() as Tool[];
    const context = normalizeContext({ systemPrompt, tools: declarations, messages: history });
    const base = { model: model.id, stream: true };
    if (google) {
      const target = model as Model<'google-generative-ai' | 'google-vertex'>;
      const strict = google.supportsGoogleStrictToolSampling(target);
      const mode = google.resolveGoogleFunctionCallingMode(declarations, undefined, strict);
      return estimatePayloadTokens({
        model: model.id,
        contents: google.convertMessages(target, context),
        config: {
          systemInstruction: systemPrompt ? sanitizeSurrogates(systemPrompt) : undefined,
          tools: google.convertTools(declarations, false, strict),
          toolConfig: mode ? { functionCallingConfig: { mode } } : undefined,
          maxOutputTokens: model.maxTokens,
          thinkingConfig: model.reasoning
            ? google.getDisabledGoogleThinkingConfig(target)
            : undefined,
        },
      });
    }
    if (responses) {
      const { compat } = model as Model<'openai-responses'>;
      const { input, requestTools } = responses.prepareResponsesPrompt(
        model,
        context,
        responsesToolCallProviders(api),
        {
          toolOptions: {
            supportsStrictMode: compat?.supportsStrictMode ?? api === 'azure-openai-responses',
          },
        },
      );
      return estimatePayloadTokens({
        ...base,
        input,
        store: false,
        prompt_cache_key: compat?.promptCacheKeyMode === 'disabled' ? undefined : sessionId,
        tools: requestTools.length ? requestTools : undefined,
        max_output_tokens:
          compat?.supportsMaxOutputTokens === false ? undefined : Math.max(16, model.maxTokens),
      });
    }
    if (completions) {
      const target = model as Model<'openai-completions'>;
      const compat = target.compat ?? {};
      const strict = compat.supportsStrictMode ? false : undefined;
      return estimatePayloadTokens({
        ...base,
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
          ? tools.map(({ name, description, parameters }) => ({
              type: 'function',
              function: { name, description, parameters, strict },
            }))
          : undefined,
      });
    }
    if (anthropic) {
      const { compat } = model as Model<'anthropic-messages'>;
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
        system: systemPrompt
          ? [{ type: 'text', text: sanitizeSurrogates(systemPrompt), cache_control: cache }]
          : undefined,
        tools: declarations.length
          ? declarations.map(({ name, description, parameters }, index) => ({
              name,
              description,
              eager_input_streaming:
                compat?.supportsEagerToolInputStreaming === false ? undefined : true,
              input_schema: { type: 'object', properties: {}, required: [], ...parameters },
              cache_control:
                index === declarations.length - 1 && compat?.supportsCacheControlOnTools !== false
                  ? cache
                  : undefined,
            }))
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

export function estimateProjectedFootprint(input: {
  systemPrompt?: string;
  tools?: readonly unknown[];
  messages: readonly AgentMessage[];
}) {
  let inputTokens = 0;
  let toolResultTextBytes = 0;
  let serializedBytes = 0;
  let anchored = false;
  for (let i = input.messages.length - 1; i >= 0; i--) {
    const message = input.messages[i]!;
    serializedBytes += Buffer.byteLength(JSON.stringify(message));
    if (message.role === 'toolResult') {
      for (const block of message.content) {
        if (block.type === 'text') toolResultTextBytes += Buffer.byteLength(block.text);
      }
    }
    if (anchored) continue;
    if (
      message.role === 'assistant' &&
      message.stopReason !== 'error' &&
      message.stopReason !== 'aborted' &&
      message.usage
    ) {
      const { totalTokens, input = 0, output = 0, cacheRead = 0, cacheWrite = 0 } = message.usage;
      const tokens = totalTokens || input + output + cacheRead + cacheWrite;
      if (Number.isFinite(tokens) && tokens > 0) {
        inputTokens += tokens;
        anchored = true;
        continue;
      }
    }
    inputTokens += estimateMessageTokens(message);
  }
  for (const part of [
    input.systemPrompt,
    input.tools?.length ? JSON.stringify(input.tools) : undefined,
  ]) {
    if (!part) continue;
    serializedBytes += Buffer.byteLength(part);
    if (!anchored) inputTokens += estimateTextTokens(part);
  }
  return { inputTokens, toolResultTextBytes, serializedBytes };
}
