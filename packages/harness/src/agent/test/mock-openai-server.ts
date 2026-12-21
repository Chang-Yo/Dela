import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import titlePrompt from '../prompts/title.md?raw';

export interface SseFrame {
  event?: string;
  data: unknown;
  delayMs?: number;
}

export type ScriptedResponse =
  | { kind: 'sse'; frames: SseFrame[]; sendDone?: boolean }
  | { kind: 'status'; status: number; json?: unknown };

export interface RecordedRequest {
  method: string;
  url: string;
  authorization: string | null;
  body: unknown;
}

const textDelta = (text: string): SseFrame => ({
  data: { choices: [{ index: 0, delta: { content: text } }] },
});

const reasoningDelta = (text: string): SseFrame => ({
  data: { choices: [{ index: 0, delta: { reasoning_content: text } }] },
});

const toolCallDelta = (part: {
  index: number;
  id?: string;
  name?: string;
  arguments?: string;
}): SseFrame => ({
  data: {
    choices: [
      {
        index: 0,
        delta: {
          tool_calls: [
            {
              index: part.index,
              ...(part.id !== undefined ? { id: part.id, type: 'function' as const } : {}),
              ...(part.name !== undefined || part.arguments !== undefined
                ? {
                    function: {
                      ...(part.name !== undefined ? { name: part.name } : {}),
                      ...(part.arguments !== undefined ? { arguments: part.arguments } : {}),
                    },
                  }
                : {}),
            },
          ],
        },
      },
    ],
  },
});

const finishFrame = (reason: string): SseFrame => ({
  data: { choices: [{ index: 0, delta: {}, finish_reason: reason }] },
});

const usageFrame = (input: number, output: number): SseFrame => ({
  data: { choices: [], usage: { prompt_tokens: input, completion_tokens: output } },
});

export const mockFrames = { textDelta, reasoningDelta, toolCallDelta, finishFrame, usageFrame };

// 系统临时端口可能落在 Fetch 禁用的范围，见 https://fetch.spec.whatwg.org/#port-blocking
const blockedPorts = new Set([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
  6679, 6697, 10080,
]);

export class MockOpenAiServer {
  readonly requests: RecordedRequest[] = [];
  readonly titleRequests: RecordedRequest[] = [];
  titleResponse: ScriptedResponse | Promise<ScriptedResponse> = {
    kind: 'sse',
    frames: [textDelta('{}'), finishFrame('stop')],
  };
  private readonly server: Server;
  private readonly queue: (ScriptedResponse | Promise<ScriptedResponse>)[] = [];
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly listeners = new Set<(request: RecordedRequest) => void>();
  private closed = false;

  private constructor() {
    this.server = createServer((request, response) => {
      void this.handle(request, response);
    });
  }

  static async start(): Promise<MockOpenAiServer> {
    const instance = new MockOpenAiServer();
    await once(instance.server.listen(0, '127.0.0.1'), 'listening');
    const { port } = instance.server.address() as AddressInfo;
    if (!blockedPorts.has(port)) return instance;
    // 取到新端口再释放旧端口，避免系统重复分配同一个。
    try {
      return await MockOpenAiServer.start();
    } finally {
      await instance.close();
    }
  }

  get baseUrl(): string {
    const address = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}/v1`;
  }

  enqueue(response: ScriptedResponse | Promise<ScriptedResponse>): void {
    this.queue.push(response);
  }

  // 监听期间只收当前用例的请求，避免并发请求混入。
  onRequest(listener: (request: RecordedRequest) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        resolve();
      }, ms);
      this.timers.add(timer);
    });
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // 连接被客户端中断（abort 测试）时避免 response 上的未处理 error 冒泡。
    response.on('error', () => {});
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      body = undefined;
    }
    const recorded: RecordedRequest = {
      method: request.method ?? '',
      url: request.url ?? '',
      authorization: request.headers.authorization ?? null,
      body,
    };
    // 标题请求与主对话并行，分开记录和应答，避免消耗工具或下一轮的回复。
    const first = (body as { messages?: { content: unknown }[] } | undefined)?.messages?.[0];
    const isTitle = first?.content === titlePrompt.trim();
    if (isTitle) this.titleRequests.push(recorded);
    else {
      this.requests.push(recorded);
      for (const listener of this.listeners) listener(recorded);
    }
    const scripted = await (isTitle ? this.titleResponse : this.queue.shift());
    if (!scripted) {
      response.writeHead(500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'mock: no scripted response' } }));
      return;
    }
    if (scripted.kind === 'status') {
      response.writeHead(scripted.status, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify(scripted.json ?? { error: { message: `mock ${scripted.status}` } }),
      );
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    for (const frame of scripted.frames) {
      if (frame.delayMs) await this.delay(frame.delayMs);
      if (this.closed || response.destroyed || response.writableEnded) return;
      if (frame.event) response.write(`event: ${frame.event}\n`);
      response.write(
        `data: ${typeof frame.data === 'string' ? frame.data : JSON.stringify(frame.data)}\n\n`,
      );
    }
    if (scripted.sendDone !== false) response.write('data: [DONE]\n\n');
    response.end();
  }
}
