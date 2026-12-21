import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { AppProcess, openPipe, type ActiveApp } from '@dela/app-host';
import { method as methodName } from '@dela/sdk/channel';
import { digest } from '@dela/sdk/signing';
import { registerAppMcp } from '@dela/harness/mcp';
import { registerAppSkill } from '@dela/harness/skills';
import { askSession, cancelRun } from '@dela/harness/runs';
import { insertSession } from '@dela/harness/sessions';
import { loadPi } from '@dela/harness/pi';
import { openSession } from '@dela/harness/commands';
import { emit } from '@dela/platform/ports';
import { appsContract, type AppTarget } from '../contract';
import { confirm, connections, createLink, readLink, requireGrant, storage } from './access';
import { appFiles } from './files';
import { Page } from './pages';

const viewTarget = z.object({ view: methodName, params: z.unknown().optional() });
const invocation = z.object({ method: methodName, input: z.unknown().optional() });
type PermissionChange = (name: string, enabled: boolean) => Promise<boolean>;

export function activate(app: ActiveApp, change: PermissionChange, reset: () => void) {
  const { manifest, signal } = app;
  let page: Page | undefined;
  const jobs = new Map<string, string>();
  const accounts = new Map<string, string>();
  const publish = (topic: string, value: unknown) => page?.publish(topic, value);
  const backend = new AppProcess(app, (method, input) => call(method, input, true), publish);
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
    if (!provider) throw new Error('此连接在当前版本中不可用');
    return provider;
  }
  async function identify(name: string) {
    const provider = connection(name);
    const domain = name.split('/')[0]!;
    const next = digest(JSON.stringify([domain, await provider.account()]));
    signal.throwIfAborted();
    const previous = accounts.get(domain);
    if (previous && previous !== next) {
      reset();
      throw new Error('账号已切换，请重新打开应用');
    }
    accounts.set(domain, next);
    return next;
  }
  async function privateScope(verify = false) {
    const identities = [];
    const domains = new Set<string>();
    for (const grant of manifest.permissions) {
      if (!grant.startsWith('connections:') || !app.grants.includes(grant)) continue;
      const name = grant.slice('connections:'.length);
      const domain = name.split('/')[0]!;
      if (domains.has(domain)) continue;
      domains.add(domain);
      identities.push((!verify && accounts.get(domain)) || (await identify(name)));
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
        return backend.call(args.method, args.input);
      }
      if (method === 'composer.append') {
        if (!app.agent) throw new Error('此应用的 Agent 功能已关闭');
        return emit(appsContract, 'compose', z.string().min(1).max(20000).parse(input));
      }
      throw new Error('页面无法使用此接口');
    }
    if (method.startsWith('secrets.')) return storage(app, await privateScope(true), method, input);
    if (method.startsWith('agent.')) return task(method, input);
    if (method === 'logger.event') {
      console.info('[app]', app.id, methodName.parse(input));
      return;
    }
    if (method === 'connections.list')
      return [...connections.keys()].filter((name) => app.grants.includes('connections:' + name));
    if (method === 'connections.disconnect')
      return change('connections:' + z.string().parse(input), false);
    if (method === 'connections.call') {
      const args = z.object({ name: z.string(), input: z.unknown().optional() }).parse(input);
      const provider = connection(args.name);
      const result = await provider.call(args.input, {
        signal,
        media: (read) => {
          if (!page) throw new Error('请先打开应用页面');
          return page.issue(read);
        },
      });
      signal.throwIfAborted();
      await identify(args.name);
      return result;
    }
    throw new Error('未知的宿主操作');
  }
  return {
    instance: randomUUID(),
    dispose,
    page: () => page,
    async open(target: AppTarget) {
      const view = getView(target.view);
      let params = target.params;
      if (target.link) {
        params = readLink(app, await privateScope(true), view.id, target.link);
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
