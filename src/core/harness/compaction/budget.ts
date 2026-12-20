import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { isJsonObject } from '../../config-files';
import type { CompactionBudgets } from '../contracts';
import { estimateTextTokens } from '../token-estimate';

export { loadWireEstimator, responsesToolCallProviders } from './wire-request';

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
  // Anthropic SDK 把 betas 移入请求头。
  if (
    isJsonObject(value) &&
    typeof value.max_tokens === 'number' &&
    Array.isArray(value.messages) &&
    Array.isArray(value.betas)
  ) {
    const { betas: _betas, ...body } = value;
    value = body;
  }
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
