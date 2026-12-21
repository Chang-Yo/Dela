import { channel } from './channel.js';
import { appContext, type AppIdentity } from './index.js';

function connect(port: MessagePort, app: AppIdentity, params: unknown) {
  const subscriptions = new Map<string, Set<(data: unknown) => void>>();
  const rpc = channel(
    (message) => port.postMessage(message),
    () => {
      throw new Error('页面不接受宿主调用');
    },
    (topic, data) => {
      for (const listener of subscriptions.get(topic) ?? []) listener(data);
    },
  );
  port.onmessage = (event) => rpc.receive(event.data);
  window.addEventListener(
    'pagehide',
    () => {
      rpc.close();
      port.close();
    },
    { once: true },
  );
  return {
    host: appContext(app, rpc.call),
    params,
    composer: { append: (text: string) => rpc.call<void>('composer.append', text) },
    backend: {
      call: <T = unknown>(method: string, input?: unknown) =>
        rpc.call<T>('backend.call', { method, input }),
      subscribe: (topic: string, listener: (data: unknown) => void) => {
        const set = subscriptions.get(topic) ?? new Set();
        set.add(listener);
        subscriptions.set(topic, set);
        return () => {
          set.delete(listener);
        };
      },
    },
  };
}

export type PageContext = ReturnType<typeof connect>;
declare global {
  interface Window {
    delaApp?: PageContext;
  }
}
export const ready = new Promise<PageContext>((resolve) => {
  function onMessage(event: MessageEvent) {
    const port = event.ports[0];
    if (event.source !== window.parent || !port || event.data?.type !== 'dela.connect') return;
    window.removeEventListener('message', onMessage);
    window.delaApp = connect(port, event.data.app, event.data.params);
    resolve(window.delaApp);
  }
  window.addEventListener('message', onMessage);
});
