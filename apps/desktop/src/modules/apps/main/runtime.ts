import { randomUUID } from 'node:crypto';
import { accessSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import {
  createWorkspaceEntry,
  workspaceRootDirectory,
  workspaceProjects,
  projectLocation,
} from '../../workspace';
import { workspaceContract } from '../../workspace/contract';
import { join } from 'node:path';
import { z } from 'zod';
import { shell } from 'electron';
import { contributions } from './contributions';
import { appBrowser, httpsUrl } from './browser';
import { issueMedia } from './media';
import { AppProcess, openPipe, type ActiveApp } from '@dela-agent/app-host';
import { method as methodName } from '@dela-agent/sdk/channel';
import { digest } from '@dela-agent/sdk/signing';
import { registerAppMcp } from '@dela-agent/harness/mcp';
import { registerAppSkill } from '@dela-agent/harness/skills';
import { askSession, cancelRun } from '@dela-agent/harness/runs';
import { insertSession } from '@dela-agent/harness/sessions';
import { loadPi } from '@dela-agent/harness/pi';
import { openSession } from '@dela-agent/harness/commands';
import { emit, hostPorts } from '@dela-agent/platform/ports';
import { appsContract, type AppTarget } from '../contract';
import {
  confirm,
  connections,
  createLink,
  readLink,
  requireGrant,
  storage,
  privateFolder,
} from './access';
import { appFiles, fileReferences } from './files';
import { Page } from './pages';

const viewTarget = z.object({ view: methodName, params: z.unknown().optional() });
const invocation = z.object({ method: methodName, input: z.unknown().optional() });
type PermissionChange = (name: string, enabled: boolean) => Promise<boolean>;

export function activate(
  app: ActiveApp,
  change: PermissionChange,
  reset: () => void,
  changed: () => void = () => {},
) {
  const { manifest, signal } = app;
  let page: Page | undefined;
  const jobs = new Map<string, string>();
  const accounts = new Map<string, string>();
  const linked = new Map<string, ReturnType<typeof connection>>();
  const publish = (topic: string, value: unknown) => page?.publish(topic, value);
  const backend = new AppProcess(app, (method, input) => call(method, input, true), publish);
  const provide = (method: string, input?: unknown) =>
    backend.call('host.provide', { method, input });
  const refs = fileReferences(app);
  const sources = contributions(app, provide, changed);
  const browser = appBrowser(app, provide);
  const files = appFiles(
    app,
    (url) => {
      const read = page?.media.get(url);
      if (!read) throw new Error('播放地址已过期');
      return read;
    },
    publish,
  );
  function dispose() {
    page?.close();
    for (const [id, status] of jobs) if (status === 'running') cancelRun(id);
  }
  if (app.agent) {
    for (const path of manifest.contributes.skills)
      registerAppSkill(join(app.directory, path), signal, { id: app.id, label: manifest.name });
    for (const server of manifest.contributes.mcpServers) {
      const suffix = digest([app.publisher, app.id, server.id].join(':')).slice(0, 8);
      const name = `app_${server.id.slice(0, 12).replaceAll('-', '_')}_${suffix}`;
      const remove = registerAppMcp({
        name,
        app: app.id,
        version: manifest.version,
        open: (sdk) => {
          signal.throwIfAborted();
          if ('url' in server)
            return new sdk.StreamableHttpTransport({
              url: server.url,
              fetch: (input, options) => fetch(input, { ...options, redirect: 'error' }),
            });
          return new sdk.PipeTransport({
            open: async (output) =>
              'managed' in server
                ? backend.open(output)
                : openPipe(app, server.entry, server.args ?? [], output),
          });
        },
      });
      signal.addEventListener('abort', remove, { once: true });
    }
  }
  function getView(view: string) {
    const entry = manifest.contributes.views.find((v) => v.id === view);
    if (!entry) throw new Error('应用页面不可用');
    return entry;
  }
  function connection(name: string) {
    requireGrant(app, 'connections:' + name);
    const provider = connections.get(name);
    if (!provider) throw new Error('请安装并启用提供连接的应用 ' + name.split('/')[0]);
    if (provider.publisher !== app.publisher) throw new Error('只有同一发布者的应用可以共用连接');
    return provider;
  }
  async function identify(name: string) {
    const provider = connection(name);
    const domain = name.split('/')[0]!;
    const identity = await provider.account();
    const next = digest(JSON.stringify([domain, identity]));
    signal.throwIfAborted();
    const previous = accounts.get(domain);
    if (previous && previous !== next) {
      reset();
      throw new Error('账号已切换，请重新打开应用');
    }
    if (identity) {
      accounts.set(domain, next);
      linked.set(name, provider);
    }
    return next;
  }
  async function privateScope() {
    const identities = [];
    const domains = new Set<string>();
    for (const grant of manifest.permissions) {
      if (!grant.startsWith('connections:') || !app.grants.includes(grant)) continue;
      if (manifest.storageScope === 'app') continue;
      const name = grant.slice('connections:'.length);
      const domain = name.split('/')[0]!;
      if (domains.has(domain)) continue;
      domains.add(domain);
      identities.push(await identify(name));
    }
    signal.throwIfAborted();
    return identities.sort().join('/');
  }
  async function task(method: string, input: unknown) {
    requireGrant(app, 'agent.run');
    if (!app.agent) throw new Error('此应用的 Agent 功能已关闭');
    if (method === 'agent.run') {
      const text = z.string().trim().min(1).max(20000).parse(input);
      if (!(await confirm('允许「' + manifest.name + '」启动本机 Agent？', text)))
        throw new Error('已取消');
      await loadPi();
      signal.throwIfAborted();
      const id = insertSession(null);
      jobs.set(id, 'running');
      void askSession(id, { text, attachments: [], context: [], comments: [] }, (status) =>
        jobs.set(id, status),
      ).catch(() => jobs.set(id, 'failed'));
      return id;
    }
    const id = z.uuid().parse(input);
    const status = jobs.get(id);
    if (!status) throw new Error('任务不属于此应用');
    if (method === 'agent.cancel') {
      if (status === 'running') cancelRun(id);
      return;
    }
    if (method === 'agent.observe')
      return {
        status,
        result:
          status === 'completed'
            ? openSession(id).messages.findLast((m) => m.role === 'assistant')?.content
            : undefined,
      };
    throw new Error('未知任务操作');
  }
  async function call(method: string, input: unknown, fromBackend: boolean) {
    signal.throwIfAborted();
    if (method === 'permissions.query') return app.grants.includes(z.string().parse(input));
    if (method === 'permissions.request') return change(z.string().parse(input), true);
    if (
      !fromBackend &&
      [
        'storage.directory',
        'editor.openFile',
        'workspace.chooseDirectory',
        'workspace.exportBytes',
        'workspace.exportPath',
      ].includes(method)
    )
      throw new Error('页面无法使用此接口');
    if (method === 'storage.directory') return privateFolder(app, '');
    if (method === 'workbench.openExternal') {
      requireGrant(app, method);
      const url = httpsUrl.parse(input);
      return shell.openExternal(url);
    }
    if (method.startsWith('storage.')) return storage(app, await privateScope(), method, input);
    if (
      method.startsWith('workspace.') ||
      method.startsWith('editor.') ||
      method.startsWith('downloads.')
    )
      return files(method, input);
    if (method === 'workbench.openView' || method === 'workbench.link') {
      const { view, params } = viewTarget.parse(input);
      getView(view);
      if (method === 'workbench.link') return createLink(app, await privateScope(), view, params);
      return emit(appsContract, 'navigate', { id: app.id, view, params });
    }
    if (!fromBackend) {
      if (method === 'backend.call') {
        const args = invocation.parse(input);
        if (args.method.startsWith('host.')) throw new Error('页面无法调用宿主专用方法');
        return backend.call(args.method, args.input);
      }
      if (method === 'composer.append') {
        if (!app.agent) throw new Error('此应用的 Agent 功能已关闭');
        return emit(appsContract, 'compose', z.string().min(1).max(20000).parse(input));
      }
      throw new Error('页面无法使用此接口');
    }
    if (method === 'app.invalidate') {
      const owner = sources.current();
      await sources.invalidate();
      if (owner !== sources.current() || !owner) refs.clear();
      if (manifest.contributes.connections) changed();
      return;
    }
    if (method === 'dialog.confirm') {
      const { title, detail } = z
        .object({ title: z.string().trim().min(1).max(160), detail: z.string().max(16000) })
        .parse(input);
      return confirm(manifest.name + ' · ' + title, detail);
    }
    if (method === 'agent.file') return refs.add(input);
    if (method.startsWith('projects.')) {
      requireGrant(app, 'projects');
      const paths = hostPorts().paths;
      function inside(parent: string, child: string) {
        const path = relative(resolve(parent), resolve(child));
        return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
      }
      const allowed = (path: string) => {
        try {
          const root = realpathSync(path);
          return ![
            paths.userData(),
            join(paths.home(), '.dela'),
            join(paths.home(), '.dela-dev'),
          ].some((dir) => inside(root, dir) || inside(dir, root));
        } catch {
          return false;
        }
      };
      if (method === 'projects.list')
        return workspaceProjects.local().filter((project) => allowed(project.path));
      if (method === 'projects.changed')
        return emit(workspaceContract, 'changed', [paths.storage()]);
      if (method === 'projects.create') {
        const name = z
          .string()
          .trim()
          .min(1)
          .max(160)
          .regex(/^[^\\/:*?"<>|\p{Cc}]+$/u)
          .refine((value) => !value.startsWith('.') && !value.endsWith('.'))
          .parse(input);
        const root = workspaceRootDirectory();
        if (!allowed(root)) throw new Error('请使用独立的工作目录');
        try {
          accessSync(join(root, name));
          throw new Error('工作目录内已存在同名文件或文件夹');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        const created = await createWorkspaceEntry({ kind: 'project', name, parentId: null });
        const location = projectLocation(created.id);
        if (location.kind !== 'local') throw new Error('只支持本地项目');
        return { id: created.id, name: created.name, path: location.path };
      }
    }
    if (method.startsWith('browser.')) return browser.call(method, input);
    if (method === 'media.issue')
      return issueMedia(app, input, provide, browser, page, sources.recipients);
    if (method.startsWith('secrets.')) return storage(app, '', method, input);
    if (method.startsWith('agent.')) return task(method, input);
    if (method === 'logger.event') {
      console.info('[app]', app.id, methodName.parse(input));
      return;
    }
    if (method === 'connections.list')
      return [...connections.keys()].filter(
        (name) =>
          app.grants.includes('connections:' + name) &&
          connections.get(name)?.publisher === app.publisher,
      );
    if (method === 'connections.disconnect')
      return change('connections:' + z.string().parse(input), false);
    if (method === 'connections.call') {
      const args = z.object({ name: z.string(), input: z.unknown().optional() }).parse(input);
      const provider = connection(args.name);
      const target = page;
      const result = await provider.call(args.input, {
        signal,
        caller: app.id,
        publisher: app.publisher,
        media: (read) => {
          if (!target || target !== page) throw new Error('请先打开应用页面');
          return target.issue(read);
        },
      });
      signal.throwIfAborted();
      if (provider !== connection(args.name)) throw new Error('连接已变化');
      await identify(args.name);
      return result;
    }
    throw new Error('未知的宿主操作');
  }
  return {
    instance: randomUUID(),
    startup: async () => {
      if (manifest.contributes.startup) await provide('startup');
    },
    sources,
    async checkConnections(provider?: string) {
      for (const [name, previous] of linked) {
        if (signal.aborted) return;
        if (connections.get(name) !== previous) {
          reset();
          return;
        }
        if (name.startsWith(provider + '/')) {
          try {
            await identify(name);
          } catch {
            if (!signal.aborted) reset();
            return;
          }
        }
      }
    },
    dispose,
    page: () => page,
    async open(target: AppTarget) {
      const view = getView(target.view);
      let params = target.params;
      if (target.link) {
        params = readLink(app, await privateScope(), view.id, target.link);
      }
      signal.throwIfAborted();
      page?.close();
      page = new Page(app, view.entry, params);
      return page.info();
    },
    request: (method: string, input: unknown) => call(method, input, false),
    close() {
      page?.close();
      page = undefined;
    },
  };
}
