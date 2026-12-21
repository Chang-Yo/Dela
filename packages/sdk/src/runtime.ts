import { method as methodName, channel, type Packet } from './channel.js';
import { serverContext, type AppBackend, type AppContext, type AppIdentity } from './index.js';

export function startApp(start: (context: AppContext) => AppBackend | Promise<AppBackend>) {
  if (!process.send) throw new Error('需要通过 Dela App Host 启动');
  const lifetime = new AbortController();
  const send = (value: Packet) => {
    if (process.connected) process.send?.(value);
  };
  const rpc = channel(
    send,
    async (method, input) => {
      const instance = await backend;
      if (method !== 'host.provide') return instance.call(method, input);
      if (!instance.provide) throw new Error('应用没有提供此功能');
      const request = input as { method: unknown; input: unknown };
      return instance.provide(methodName.parse(request.method), request.input);
    },
    () => {},
  );
  process.on('message', rpc.receive);
  const backend: Promise<AppBackend> = rpc
    .call<AppIdentity>('app.identity')
    .then((identity) =>
      start(
        serverContext(identity, rpc.call, lifetime.signal, (topic, value) =>
          send({ topic, value }),
        ),
      ),
    );
  void backend.catch(() => process.exit(1));
  process.once('disconnect', () => {
    lifetime.abort();
    rpc.close();
    void backend.then((b) => b.dispose?.()).finally(() => process.exit(0));
  });
}
