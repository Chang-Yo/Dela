import type { PtcToolResult } from '../contracts';

export const DEFAULT_MAX_CONCURRENCY = 16;
export const DEFAULT_MAX_TOOL_CALLS = 100;

export function failedCall(toolCallId: string, code: string, message: string): PtcToolResult {
  return {
    status: 'failed',
    isError: true,
    output: message,
    data: undefined,
    truncation: { truncated: false },
    error: { code, message, retryable: false, toolCallId },
  };
}

interface Pending {
  mode: 'parallel' | 'sequential';
  execute(signal: AbortSignal): Promise<PtcToolResult>;
  resolve(value: PtcToolResult): void;
  reject(reason: unknown): void;
}

export class SubcallScheduler {
  private readonly queue: Pending[] = [];
  private readonly controller = new AbortController();
  private activeCount = 0;
  private writing = false;
  private callIndex = 0;

  constructor(
    private readonly maxConcurrency = DEFAULT_MAX_CONCURRENCY,
    private readonly maxToolCalls = DEFAULT_MAX_TOOL_CALLS,
  ) {}

  schedule(
    toolCallId: string,
    mode: Pending['mode'],
    execute: Pending['execute'],
  ): Promise<PtcToolResult> {
    if (++this.callIndex > this.maxToolCalls) {
      return Promise.resolve(
        failedCall(
          toolCallId,
          'PTC_TOOL_CALL_LIMIT_EXCEEDED',
          `Tool call limit exceeded (max ${this.maxToolCalls} calls per run_code).`,
        ),
      );
    }
    if (this.controller.signal.aborted) return Promise.reject(this.controller.signal.reason);
    return new Promise((resolve, reject) => {
      this.queue.push({ mode, execute, resolve, reject });
      this.drain();
    });
  }

  abortAll(reason: unknown) {
    this.controller.abort(reason);
    for (const item of this.queue.splice(0)) item.reject(reason);
  }

  private drain() {
    while (this.queue.length && !this.writing && this.activeCount < this.maxConcurrency) {
      const next = this.queue[0]!;
      if (next.mode === 'sequential' && this.activeCount) return;
      this.queue.shift();
      this.activeCount++;
      this.writing = next.mode === 'sequential';
      void this.run(next);
    }
  }

  private async run(item: Pending) {
    try {
      item.resolve(await item.execute(this.controller.signal));
    } catch (error) {
      item.reject(error);
    } finally {
      this.activeCount--;
      this.writing = false;
      this.drain();
    }
  }
}
