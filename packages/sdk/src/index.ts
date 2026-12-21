export type { AppManifest, McpServer } from './manifest.js';

export interface AppIdentity {
  id: string;
  name: string;
  version: string;
  permissions: string[];
}

export interface Download {
  id: string;
  name: string;
  received: number;
  total: number;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
}
export interface HostFile {
  id: string;
  name: string;
}
export type Call = <T = unknown>(method: string, input?: unknown) => Promise<T>;

export function appContext(app: AppIdentity, call: Call) {
  return {
    app,
    capabilities: { has: (name: string) => app.permissions.includes(name) },
    permissions: {
      query: (name: string) => call<boolean>('permissions.query', name),
      async request(name: string) {
        const granted = await call<boolean>('permissions.request', name);
        if (granted && !app.permissions.includes(name)) app.permissions.push(name);
        return granted;
      },
    },
    storage: {
      get: <T = unknown>(key: string) => call<T | null>('storage.get', { key }),
      set: (key: string, value: unknown) => call<void>('storage.set', { key, value }),
      delete: (key: string) => call<void>('storage.delete', { key }),
    },
    workspace: {
      pickFile: () => call<HostFile | null>('workspace.pickFile'),
      readFile: (file: HostFile) => call<string>('workspace.readFile', file.id),
      exportFile: (name: string, text: string) =>
        call<HostFile | null>('workspace.exportFile', { name, text }),
      exportFiles: (files: { name: string; text: string }[]) =>
        call<HostFile[] | null>('workspace.exportFiles', files),
    },
    downloads: {
      list: () => call<Download[]>('downloads.list'),
      start: (url: string, name: string) => call<void>('downloads.start', { url, name }),
      cancel: (id: string) => call<void>('downloads.cancel', id),
      reveal: (id: string) => call<void>('downloads.reveal', id),
      folder: () => call<string>('downloads.folder'),
      chooseFolder: () => call<string>('downloads.chooseFolder'),
    },
    editor: { openDocument: (file: HostFile) => call<void>('editor.openDocument', file.id) },
    workbench: {
      openView: (view: string, params?: unknown) =>
        call<void>('workbench.openView', { view, params }),
      link: (view: string, params?: unknown) => call<string>('workbench.link', { view, params }),
    },
  };
}

export function serverContext(
  app: AppIdentity,
  call: Call,
  signal: AbortSignal,
  publish: (topic: string, value?: unknown) => void,
) {
  const client = appContext(app, call);
  return {
    ...client,
    signal,
    publish,
    connections: {
      list: () => call<string[]>('connections.list'),
      request: (name: string) => client.permissions.request('connections:' + name),
      call: <T = unknown>(name: string, input?: unknown) =>
        call<T>('connections.call', { name, input }),
      disconnect: (name: string) => call<void>('connections.disconnect', name),
    },
    secrets: {
      has: (key: string) => call<boolean>('secrets.has', { key }),
      get: (key: string) => call<string | null>('secrets.get', { key }),
      store: (key: string, value: string) => call<void>('secrets.store', { key, value }),
      delete: (key: string) => call<void>('secrets.delete', { key }),
    },
    agent: {
      run: (prompt: string) => call<string>('agent.run', prompt),
      observe: (id: string) => call<{ status: string; result?: string }>('agent.observe', id),
      cancel: (id: string) => call<void>('agent.cancel', id),
    },
    logger: { event: (code: string) => call<void>('logger.event', code) },
  };
}
export type AppContext = ReturnType<typeof serverContext>;
export type AppBackend = {
  call: (method: string, input: unknown) => unknown;
  dispose?: () => unknown;
};
