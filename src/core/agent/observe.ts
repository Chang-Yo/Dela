import { randomUUID } from 'node:crypto';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, AssistantMessageEventStream, Usage } from '@earendil-works/pi-ai';
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import { clip, createLogger, previewPayload, shouldCapturePayloads } from '../observability';

export type ObservedSessionKind = 'main' | 'subagent' | 'sidechat';

const llmLog = createLogger('agent.llm');
const toolLog = createLogger('agent.tool');
const compactionLog = createLogger('agent.compaction');
const retryLog = createLogger('agent.retry');

const diagnosticHeaderNames = new Set([
  'x-request-id',
  'request-id',
  'anthropic-request-id',
  'openai-processing-ms',
  'cf-ray',
  'retry-after',
  'x-ratelimit-remaining-requests',
  'x-ratelimit-remaining-tokens',
  'content-type',
]);

export function pickUsage(usage: Usage | undefined) {
  if (!usage) return undefined;
  return {
    input: usage.input,
    output: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    ...(usage.reasoning !== undefined ? { reasoning: usage.reasoning } : {}),
    totalTokens: usage.totalTokens,
  };
}

export function pickResponseHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!headers) return undefined;
  const picked: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (diagnosticHeaderNames.has(lower)) picked[lower] = clip(value, 128);
  }
  return Object.keys(picked).length ? picked : undefined;
}

function errorTextOfResult(result: unknown): string | undefined {
  if (!result || typeof result !== 'object') return undefined;
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return undefined;
  const text = content
    .flatMap((block) =>
      block &&
      typeof block === 'object' &&
      (block as { type?: unknown }).type === 'text' &&
      typeof (block as { text?: unknown }).text === 'string'
        ? [(block as { text: string }).text]
        : [],
    )
    .join('\n')
    .trim();
  return text ? clip(text, 300) : undefined;
}

function argKeysOf(args: unknown): string[] | undefined {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return undefined;
  return Object.keys(args).slice(0, 20);
}

export function createSessionObserver(
  sessionId: string,
  getTurnId: () => string | undefined,
  kind: ObservedSessionKind,
) {
  const toolStarts = new Map<string, number>();
  let compactionStartedAt: number | undefined;
  let messageStartedAt: number | undefined;
  let firstTokenRecorded = false;

  return function onObservedEvent(event: AgentSessionEvent): void {
    const turnId = getTurnId();
    switch (event.type) {
      case 'message_start':
        if (event.message.role === 'assistant') {
          messageStartedAt = Date.now();
          firstTokenRecorded = false;
        }
        break;
      case 'message_update':
        if (
          !firstTokenRecorded &&
          messageStartedAt !== undefined &&
          event.message.role === 'assistant' &&
          (event.assistantMessageEvent.type === 'text_delta' ||
            event.assistantMessageEvent.type === 'thinking_delta' ||
            event.assistantMessageEvent.type === 'toolcall_delta')
        ) {
          firstTokenRecorded = true;
          llmLog.debug('first_token', {
            sessionId,
            turnId,
            durationMs: Date.now() - messageStartedAt,
            data: { kind, deltaType: event.assistantMessageEvent.type },
          });
        }
        break;
      case 'message_end': {
        if (event.message.role !== 'assistant') break;
        const message = event.message as AssistantMessage;
        let toolCalls = 0;
        let textChars = 0;
        let thinkingChars = 0;
        for (const block of message.content) {
          if (block.type === 'toolCall') toolCalls++;
          else if (block.type === 'text') textChars += block.text.length;
          else if (block.type === 'thinking') thinkingChars += block.thinking.length;
        }
        const level = message.stopReason === 'error' ? 'warn' : 'debug';
        llmLog[level]('message.end', {
          sessionId,
          turnId,
          durationMs: message.durationMs,
          data: {
            kind,
            model: message.model,
            responseModel: message.responseModel,
            responseId: message.responseId,
            stopReason: message.stopReason,
            rawStopReason: message.rawStopReason,
            errorMessage: message.errorMessage,
            usage: pickUsage(message.usage),
            toolCalls,
            textChars,
            thinkingChars,
            ...(message.diagnostics?.length ? { diagnostics: message.diagnostics } : {}),
          },
        });
        break;
      }
      case 'tool_execution_start': {
        toolStarts.set(event.toolCallId, Date.now());
        const preview = previewPayload(event.args);
        const argKeys = argKeysOf(event.args);
        toolLog.debug('tool.start', {
          sessionId,
          turnId,
          toolCallId: event.toolCallId,
          parentToolCallId: event.parentToolCallId,
          data: {
            kind,
            toolName: event.toolName,
            ...(argKeys ? { argKeys } : {}),
            ...(preview ? { preview } : {}),
          },
        });
        break;
      }
      case 'tool_execution_end': {
        const started = toolStarts.get(event.toolCallId);
        toolStarts.delete(event.toolCallId);
        const durationMs =
          event.durationMs ?? (started !== undefined ? Date.now() - started : undefined);
        const preview = previewPayload(event.result);
        const errorText = event.isError ? errorTextOfResult(event.result) : undefined;
        const level = event.isError ? 'warn' : 'info';
        toolLog[level]('tool.end', {
          sessionId,
          turnId,
          toolCallId: event.toolCallId,
          parentToolCallId: event.parentToolCallId,
          durationMs,
          data: {
            kind,
            toolName: event.toolName,
            isError: event.isError,
            ...(errorText ? { errorText } : {}),
            ...(preview ? { preview } : {}),
          },
        });
        break;
      }
      case 'compaction_start':
        compactionStartedAt = Date.now();
        compactionLog.info('compaction.start', {
          sessionId,
          turnId,
          data: { kind, reason: event.reason },
        });
        break;
      case 'compaction_end': {
        const durationMs =
          compactionStartedAt !== undefined ? Date.now() - compactionStartedAt : undefined;
        compactionStartedAt = undefined;
        const level = event.errorMessage ? 'warn' : 'info';
        compactionLog[level]('compaction.end', {
          sessionId,
          turnId,
          durationMs,
          data: {
            kind,
            reason: event.reason,
            aborted: event.aborted,
            willRetry: event.willRetry,
            tokensBefore: event.result?.tokensBefore,
            estimatedTokensAfter: event.result?.estimatedTokensAfter,
            errorMessage: event.errorMessage,
          },
        });
        break;
      }
      case 'auto_retry_start':
        retryLog.warn('retry.start', {
          sessionId,
          turnId,
          data: {
            kind,
            attempt: event.attempt,
            maxAttempts: event.maxAttempts,
            delayMs: event.delayMs,
            errorMessage: event.errorMessage,
          },
        });
        break;
      case 'auto_retry_end':
        retryLog[event.success ? 'info' : 'error']('retry.end', {
          sessionId,
          turnId,
          data: {
            kind,
            success: event.success,
            attempt: event.attempt,
            finalError: event.finalError,
          },
        });
        break;
      case 'summarization_retry_scheduled':
        compactionLog.warn('retry.scheduled', {
          sessionId,
          turnId,
          data: {
            kind,
            attempt: event.attempt,
            maxAttempts: event.maxAttempts,
            delayMs: event.delayMs,
            errorMessage: event.errorMessage,
          },
        });
        break;
      case 'summarization_retry_finished':
        compactionLog.debug('retry.finished', {
          sessionId,
          turnId,
          data: { kind },
        });
        break;
    }
  };
}

export function wrapStreamFunction(
  baseStream: StreamFn,
  meta: {
    sessionId?: string;
    getTurnId?: () => string | undefined;
    isCompacting: () => boolean;
  },
): StreamFn {
  return (model, context, options) => {
    const requestId = randomUUID().slice(0, 8);
    const startedAt = Date.now();
    const sessionId = meta.sessionId;
    const turnId = meta.getTurnId?.();
    const compacting = meta.isCompacting();
    let httpStatus: number | undefined;
    let responseMs: number | undefined;
    let responseHeaders: Record<string, string> | undefined;

    llmLog.debug('request.start', {
      sessionId,
      turnId,
      data: {
        requestId,
        provider: model.provider,
        model: model.id,
        api: model.api,
        compacting,
        messageCount: context.messages.length,
      },
    });

    const userOnResponse = options?.onResponse;
    const userOnPayload = options?.onPayload;

    const wrappedOptions = {
      ...options,
      onResponse: (
        response: { status: number; headers: Record<string, string> },
        targetModel: typeof model,
      ) => {
        httpStatus = response.status;
        responseMs = Date.now() - startedAt;
        responseHeaders = pickResponseHeaders(response.headers);
        return userOnResponse?.(response, targetModel);
      },
      onPayload: shouldCapturePayloads()
        ? (payload: unknown, targetModel: typeof model) => {
            const preview = previewPayload(payload, 2048);
            if (preview) {
              llmLog.debug('request.payload', {
                sessionId,
                turnId,
                data: { requestId, preview },
              });
            }
            return userOnPayload?.(payload, targetModel);
          }
        : userOnPayload,
    };

    const attach = (stream: AssistantMessageEventStream) => {
      void stream.result().then(
        (reply) => {
          const level = reply.stopReason === 'error' ? 'error' : 'info';
          llmLog[level]('request.end', {
            sessionId,
            turnId,
            durationMs: reply.durationMs ?? Date.now() - startedAt,
            data: {
              requestId,
              provider: model.provider,
              model: model.id,
              api: model.api,
              compacting,
              httpStatus,
              responseMs,
              responseHeaders,
              responseId: reply.responseId,
              responseModel: reply.responseModel,
              stopReason: reply.stopReason,
              rawStopReason: reply.rawStopReason,
              errorMessage: reply.errorMessage,
              usage: pickUsage(reply.usage),
            },
          });
        },
        (error: unknown) => {
          llmLog.error('request.failed', {
            sessionId,
            turnId,
            durationMs: Date.now() - startedAt,
            error,
            data: {
              requestId,
              provider: model.provider,
              model: model.id,
              api: model.api,
              compacting,
              httpStatus,
            },
          });
        },
      );
      return stream;
    };

    const result = baseStream(model, context, wrappedOptions);
    return result instanceof Promise ? result.then(attach) : attach(result);
  };
}
