import { z } from 'zod';
import type { Call } from './index.js';

export const method = z.string().regex(/^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/);
const id = z.int().positive();
export const packet = z.union([
  z.strictObject({ id, method, input: z.unknown().optional() }),
  z.strictObject({ id, value: z.unknown().optional(), error: z.string().max(1024).optional() }),
  z.strictObject({ topic: method, value: z.unknown().optional() }),
]);
export type Packet = z.infer<typeof packet>;

export function channel(
  send: (message: Packet) => void,
  handle: (method: string, input: unknown) => unknown,
  notify: (topic: string, value: unknown) => void,
) {
  let next = 0;
  let closed = false;
  const waiting = new Map<number, (value: unknown, error?: string) => void>();
  const call: Call = <T>(method: string, input?: unknown) =>
    new Promise<T>((resolve, reject) => {
      if (closed) throw new Error('连接已关闭');
      const id = ++next;
      const timer = setTimeout(() => finish(null, '应用请求超时'), 120_000);
      function finish(value: unknown, error?: string) {
        clearTimeout(timer);
        waiting.delete(id);
        if (error !== undefined) reject(new Error(error));
        else resolve(value as T);
      }
      waiting.set(id, finish);
      try {
        send({ id, method, input });
      } catch {
        finish(null, '连接已关闭');
      }
    });
  return {
    call,
    receive(raw: unknown) {
      if (closed) return;
      const parsed = packet.safeParse(raw);
      if (!parsed.success) return;
      const m = parsed.data;
      if ('topic' in m) notify(m.topic, m.value);
      else if ('method' in m) {
        const reply = (response: Packet) => {
          if (!closed) send(response);
        };
        void Promise.resolve()
          .then(() => handle(m.method, m.input))
          .then(
            (value) => reply({ id: m.id, value }),
            (err: unknown) =>
              reply({
                id: m.id,
                error: err instanceof Error ? err.message.slice(0, 1024) : '应用调用失败',
              }),
          )
          .catch(() => {});
      } else waiting.get(m.id)?.(m.value, m.error);
    },
    close() {
      closed = true;
      for (const finish of waiting.values()) finish(null, '应用已停用');
    },
  };
}
