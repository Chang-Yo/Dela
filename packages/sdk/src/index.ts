export type { AppManifest, McpServer } from './manifest.js';

export type {
  AppSearchHit,
  AppTask,
  AppTaskGroup,
  AppLibraryEntry,
  AppNotice,
} from './contributions.js';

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
export interface AppProject {
  id: string;
  name: string;
  path: string;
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
      openExternal: (url: string) => call<void>('workbench.openExternal', url),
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
    invalidate: () => call<void>('app.invalidate'),
    storage: {
      ...client.storage,
      directory: () => call<string>('storage.directory'),
    },
    workspace: {
      ...client.workspace,
      exportBytes: (name: string, base64: string) =>
        call<HostFile | null>('workspace.exportBytes', { name, base64 }),
      exportPath: (name: string, path: string) =>
        call<HostFile | null>('workspace.exportPath', { name, path }),
      chooseDirectory: () => call<string | null>('workspace.chooseDirectory'),
    },
    editor: {
      ...client.editor,
      openFile: (path: string) => call<void>('editor.openFile', path),
    },
    dialog: {
      confirm: (title: string, detail: string) =>
        call<boolean>('dialog.confirm', { title, detail }),
    },
    projects: {
      list: () => call<AppProject[]>('projects.list'),
      create: (name: string) => call<AppProject>('projects.create', name),
      changed: () => call<void>('projects.changed'),
    },
    browser: {
      open: (options: {
        url: string;
        title: string;
        finish?: string[];
        hidden?: boolean;
        capture?: string[];
        probe?: boolean;
      }) => call<string | null>('browser.open', options),
      request: (
        url: string,
        options?: {
          method?: 'GET' | 'POST';
          headers?: Record<string, string>;
          body?: string;
          redirect?: 'manual' | 'follow';
          encoding?: 'utf8' | 'base64';
        },
      ) =>
        call<{ url: string; status: number; headers: Record<string, string>; body: string }>(
          'browser.request',
          { url, ...options },
        ),
      hasCookies: (url?: string) => call<boolean>('browser.hasCookies', url),
      clear: () => call<void>('browser.clear'),
    },
    media: {
      issue: (
        url: string,
        headers?: Record<string, string>,
        options?: { recipient?: string; refresh?: unknown; session?: boolean },
      ) => call<string>('media.issue', { url, headers, ...options }),
    },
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
      file: (path: string) => call<{ type: 'app-file'; id: string }>('agent.file', path),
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
  /** Host-only contributions are never forwarded from view calls. */
  provide?: (method: string, input: unknown) => unknown;
  dispose?: () => unknown;
};
