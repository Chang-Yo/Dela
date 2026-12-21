import { randomInt } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import type {
  CodemodeHostCall,
  CodemodeOutcome,
  CodemodeStoreWrites,
} from '@earendil-works/pi-codemode';
import type { SessionEntry, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import { isJsonObject } from '@dela-agent/platform/config-files';
import { errorMessage } from '@dela-agent/platform/contract';
import type {
  HarnessToolDescriptor,
  PtcChildCallSummary,
  PtcExecutionDetails,
  PtcToolResult,
} from '../contracts';
import { collapseSingleLine } from '../token-estimate';
import { coerceToolArguments } from '../tool-search/coercion';
import { executeLiveTool } from '../tool-search/tools';
import type { ObserveTool } from '../tool-telemetry';
import { getSubcallExecutionMode, isPtcCallable, PTC_DIRECT_ONLY_TOOL_NAMES } from './policy';
import { formatPtcReturn } from './return-format';
import { failedCall, SubcallScheduler } from './subcall-scheduler';
import { renderToolSdk } from './tool-sdk';

const STORE_TYPE = 'dela-ptc-store';
export const unpackedPath = (path: string) =>
  path.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
const runInput = z.strictObject({
  code: z.string().min(1),
  description: z.string().max(1024).optional(),
  timeout_ms: z.int().optional(),
});

interface RunCodeOptions {
  observeTool?: ObserveTool;
  inlineTools: readonly HarnessToolDescriptor[];
  compactDescription?: boolean;
  getLiveTools(): Promise<readonly HarnessToolDescriptor[]>;
  appendEntry?(customType: string, data: CodemodeStoreWrites): void;
  sessionId?: string;
  getOutputLimits?(): { maxBytes: number; maxTokens: number; maxPreviewTokens?: number };
  isLocalReadable?: boolean;
  maxJsComputeMs?: number;
}

export function branchStore(entries: readonly SessionEntry[]) {
  const store = new Map<string, unknown>();
  for (const entry of entries) {
    if (entry.type !== 'custom' || entry.customType !== STORE_TYPE) continue;
    const { data } = entry;
    if (!isJsonObject(data) || !isJsonObject(data.set) || !Array.isArray(data.delete)) continue;
    for (const [key, value] of Object.entries(data.set)) store.set(key, value);
    for (const key of data.delete) store.delete(key);
  }
  return Object.fromEntries(store);
}

function readData(text: string) {
  const content = text.replace(
    /\n\n\[(?:Showing lines |\d+ more lines in file\.)[^\n]*Use offset=\d+ to continue\.\]$/,
    '',
  );
  const lines = content.split('\n');
  const prefix = /^[ \t]*\d+(?:\t|→| *\| ?|: )/;
  if (lines.every((line) => !line || prefix.test(line)) && prefix.test(content)) {
    return { content: lines.map((line) => line.replace(prefix, '')).join('\n'), rawOutput: text };
  }
  return { content };
}

function toolResult(
  child: PtcChildCallSummary,
  result: AgentToolResult<unknown>,
  facts: string[],
): PtcToolResult {
  const { name, id } = child;
  const output = result.content
    .flatMap((item) => (item.type === 'text' ? [item.text] : []))
    .join('\n');
  const details = isJsonObject(result.details) ? result.details : {};
  const info = isJsonObject(details.truncation) ? details.truncation : details;
  const structured = isJsonObject(result.structuredContent) ? result.structuredContent : {};
  const path = info.fullOutputPath ?? details.fullOutputPath ?? structured.full_output_path;
  const offset =
    name === 'read' ? /Use offset=(\d+) to continue\.\]$/.exec(output)?.[1] : undefined;
  const next = info.nextOffset ?? (offset ? Number(offset) : undefined);
  const truncated =
    info.truncated === true || structured.truncated === true || offset !== undefined;
  if (typeof path === 'string') facts.push(`${name} full output saved to ${path}`);

  let data: unknown = result.structuredContent;
  if (name === 'bash') {
    const code =
      structured.exit_code ??
      structured.exitCode ??
      details.exitCode ??
      Number(/(?:exited with code|exit code:?)\s+(-?\d+)/i.exec(output)?.[1] ?? 0);
    if (code !== 0) facts.push(`bash exited with code ${code}.`);
    if (data === undefined) data = { output, exitCode: code };
  } else if (data === undefined && name === 'read') {
    data = readData(output);
  } else if (data === undefined && /^\s*[[{]/.test(output)) {
    try {
      data = JSON.parse(output);
    } catch {
      data = undefined;
    }
  }
  if (result.isError) return failedCall(id, 'PTC_TOOL_FAILED', output || `${name} failed.`);
  return {
    status: truncated ? 'truncated' : 'complete',
    isError: false,
    output,
    data,
    truncation: {
      truncated,
      ...(typeof next === 'number' && { nextOffset: next, hasMore: true }),
      ...(typeof info.hasMore === 'boolean' && { hasMore: info.hasMore }),
      ...(typeof path === 'string' && { fullOutputPath: path }),
    },
  };
}

export function createRunCodeTool(options: RunCodeOptions): ToolDefinition {
  const sdk = options.compactDescription
    ? 'Use await tools[name](args) with the same arguments as direct calls. Results include output (text), data, isError and truncation.'
    : renderToolSdk(options.inlineTools);
  return {
    name: 'run_code',
    label: 'Run code',
    exposure: 'model-only',
    executionMode: 'sequential',
    description: `Run an async JavaScript function body in QuickJS. Use await and return. Inspect result.isError for each call, including in Promise.all. Limit 100 calls, 16 concurrent reads. Writes run alone in order.
Use tool_search at the top level to discover deferred tools, then call them directly as await tools["mcp__server__tool"](args). Call task, skill, tool_search, mcp_invoke and run_code only at the top level.
Use store(key, value) and load(key) for JSON values on this session branch. Store changes commit only on success.
${sdk}`,
    parameters: z.toJSONSchema(runInput, { io: 'input' }) as ToolDefinition['parameters'],
    async execute(toolCallId, input, signal, _onUpdate, ctx) {
      const { code, description = '', timeout_ms = 120_000 } = runInput.parse(input);
      const ptc: PtcExecutionDetails['ptc'] = {
        version: 1,
        description,
        childCalls: [],
        retainedFacts: [],
      };
      const { retainedFacts } = ptc;
      const live = await options.getLiveTools();
      const tools = new Map(
        live.filter(isPtcCallable).map((entry) => [entry.definition.name, entry]),
      );
      const names = new Set([
        ...tools.keys(),
        ...options.inlineTools.filter(isPtcCallable).map((tool) => tool.definition.name),
        ...PTC_DIRECT_ONLY_TOOL_NAMES,
      ]);
      const scheduler = new SubcallScheduler();
      const controller = new AbortController();
      const { CodemodeSandbox, loadQuickJSWasm } = await import('@earendil-works/pi-codemode');
      const require = createRequire(import.meta.url);
      // Pi 只导出了 import 入口，主进程和冒烟脚本的 CommonJS 默认条件找不到它。
      const esm = {
        conditions: new Set(['node', 'import']),
        paths: [dirname(fileURLToPath(import.meta.url))],
      };
      const entry = require.resolve('@earendil-works/pi-codemode', esm);
      const worker = join(
        dirname(entry),
        'runtime',
        entry.endsWith('.ts') ? 'worker.ts' : 'worker.js',
      );
      const wasm = require.resolve('quickjs-wasi/quickjs.wasm');
      const sandbox = new CodemodeSandbox({
        workerUrl: pathToFileURL(unpackedPath(worker)),
        wasm: loadQuickJSWasm(unpackedPath(wasm)),
        memoryLimitBytes: 64 * 1024 * 1024,
      });

      let remaining = options.maxJsComputeMs ?? 2_000;
      let timer: NodeJS.Timeout | undefined;
      let started = 0;
      let delivered = 0;
      const timeout = () =>
        controller.abort(new Error('PTC_COMPUTE_TIMEOUT: JavaScript compute time limit exceeded.'));
      function resumeCompute() {
        if (timer) return;
        started = performance.now();
        timer = setTimeout(timeout, remaining);
      }

      const run = sandbox.start(code, {
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
        timeoutMs: Math.max(1_000, Math.min(600_000, timeout_ms)),
        startedAt: Date.now(),
        seed: randomInt(2 ** 32),
        store: branchStore(ctx?.sessionManager?.getBranch() ?? []),
        tools: [...names].map((name) => ({
          name,
          jsName: name,
        })),
        onStarted: resumeCompute,
        onIdle(seq) {
          // 旧轮次的空闲通知可能晚于下一次结果投递，此时 VM 已经有工作。
          if (seq !== delivered || !timer) return;
          clearTimeout(timer);
          timer = undefined;
          remaining -= performance.now() - started;
          if (remaining <= 0) timeout();
        },
        onCall(call) {
          void invoke(call).then(
            (value) => reply(call.id, { ok: true, value }),
            (error) => reply(call.id, { ok: false, message: errorMessage(error) }),
          );
        },
      });

      function reply(id: number, outcome: CodemodeOutcome) {
        if (run.finished) return;
        resumeCompute();
        run.deliver(++delivered, Date.now(), id, outcome);
      }

      async function invoke({ id, name, args }: CodemodeHostCall): Promise<PtcToolResult> {
        if (PTC_DIRECT_ONLY_TOOL_NAMES.has(name)) {
          throw new Error(
            `${name} is a top-level orchestration tool and cannot be called inside run_code.`,
          );
        }
        const child: PtcChildCallSummary = {
          id: `${toolCallId}/ptc-${id}`,
          name,
          args,
          status: 'cancelled',
        };
        ptc.childCalls.push(child);
        const initial = tools.get(name);
        const mode = initial ? getSubcallExecutionMode(initial) : 'parallel';
        const start = performance.now();
        let skillRequired = false;
        const response = await scheduler
          .schedule(child.id, mode, async (callSignal) => {
            if (!initial)
              return failedCall(child.id, 'PTC_TOOL_UNAVAILABLE', `Tool ${name} is unavailable.`);
            const current = (await options.getLiveTools()).find(
              (entry) => entry.definition.name === name,
            );
            callSignal.throwIfAborted();
            if (!current || getSubcallExecutionMode(current) !== mode) {
              return failedCall(
                child.id,
                'PTC_TOOL_UNAVAILABLE',
                `Tool ${name} is unavailable or has changed.`,
              );
            }
            const { definition } = current;
            const { value } = coerceToolArguments(
              definition.parameters,
              args === undefined ? {} : args,
            );
            const interrupted = () => {
              child.status = 'unknown';
              child.outcomeUnknown = true;
              retainedFacts.push(
                `Tool ${name} was interrupted mid-execution; external side effects have outcome_unknown — verify state before retrying`,
              );
            };
            if (mode === 'sequential')
              callSignal.addEventListener('abort', interrupted, { once: true });
            try {
              let result: AgentToolResult<unknown>;
              if (ctx?.executeTool && !current.inlineSchemaChanged) {
                const outcome = await ctx.executeTool(name, value, { signal: callSignal });
                child.id = outcome.toolCall.id;
                result = { ...outcome.result, isError: outcome.isError };
              } else {
                result = await executeLiveTool(
                  current,
                  child.id,
                  value,
                  callSignal,
                  undefined,
                  ctx,
                  toolCallId,
                );
              }
              skillRequired =
                result.isError === true &&
                isJsonObject(result.details) &&
                result.details.code === 'SKILL_REQUIRED';
              callSignal.throwIfAborted();
              return toolResult(child, result, retainedFacts);
            } finally {
              callSignal.removeEventListener('abort', interrupted);
            }
          })
          .catch((error: unknown) => failedCall(child.id, 'PTC_TOOL_FAILED', errorMessage(error)));
        const durationMs = Math.round(performance.now() - start);
        options.observeTool?.({
          toolName: name,
          toolCallId: child.id,
          parentToolCallId: toolCallId,
          durationMs,
          isError: response.isError,
          errorCode: response.error?.code,
          aborted: run.finished,
          outcomeUnknown: child.outcomeUnknown,
          skillRequired,
        });
        if (!run.finished) {
          child.durationMs = durationMs;
          child.status = response.isError ? 'failed' : 'completed';
          child.isError = response.isError;
          child.outputPreview = collapseSingleLine(response.output, 240);
          if (response.error) {
            child.error = child.outputPreview;
            retainedFacts.push(`${name} failed: ${child.error}`);
          }
        }
        return response;
      }

      const result = await run.result.finally(async () => {
        clearTimeout(timer);
        scheduler.abortAll(new Error('run_code finished.'));
        await sandbox.close();
      });
      if (result.ok) {
        const writes = result.storeWrites;
        const count = Object.keys(writes.set).length + writes.delete.length;
        if (count) {
          if (options.appendEntry) {
            options.appendEntry(STORE_TYPE, writes);
            retainedFacts.push(`Session store updated (${count} keys).`);
          } else retainedFacts.push('Session store unavailable. Changes were not saved.');
        }
      }
      const { text, ref } = await formatPtcReturn(
        result.ok ? result.value : result.error.message,
        result.output,
        ptc,
        options.sessionId
          ? {
              sessionId: options.sessionId,
              toolCallId,
              isLocalReadable: options.isLocalReadable,
              ...options.getOutputLimits?.(),
            }
          : undefined,
      );
      return {
        content: [{ type: 'text', text }],
        isError: !result.ok,
        details: { ptc, ...(ref && { externalizedOutput: ref }) },
      };
    },
  };
}
