import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { registerResourceResolver } from '@dela-agent/harness/resources';
import { sourceId } from './main/contributions';
import { appResource } from './main/files';
import { dialog } from 'electron';
import { AppHost, inspectPackage, type InstalledApp } from '@dela-agent/app-host';
import { implement } from '@dela-agent/platform/contract';
import { emit, hostPorts } from '@dela-agent/platform/ports';
import { defineModule } from '../../../../../host/module';
import {
  readLocalDocument,
  readLocalResource,
  readDocument,
  importWorkspaceFiles,
  previewFileResponse,
  registerPreviewHost,
} from '../workspace';
import { appsContract, type AppInfo } from './contract';
import { activate } from './main/runtime';
import { confirm, permissionLabel } from './main/access';
export { activate as activateApp };
export { registerAppConnection, type AppConnection } from './main/access';

const live = new Map<string, ReturnType<typeof activate>>();
function info(app: InstalledApp): AppInfo {
  const { manifest, enabled, grants, agent, revision, publisher } = app;
  const { contributes: c, icon } = manifest;
  const key = live.get(app.id)?.sources.current();
  const data = icon ? readFileSync(join(app.directory, icon)) : null;
  return {
    id: app.id,
    instance: live.get(app.id)?.instance ?? '',
    labels: Object.fromEntries(manifest.permissions.map((p) => [p, permissionLabel(p)])),
    publisher,
    enabled,
    agent,
    revision,
    grants,
    permissions: manifest.permissions,
    name: manifest.name,
    version: manifest.version,
    views: c.views.map(({ id, title }) => ({ id, title })),
    primary: c.primaryNavigation?.view,
    icon:
      data && data.length <= 65536
        ? 'data:image/' +
          (icon?.endsWith('.svg') ? 'svg+xml' : 'png') +
          ';base64,' +
          data.toString('base64')
        : undefined,
    preset: c.primaryNavigation?.defaultVisible ? 'app:' + publisher + ':' + app.id : undefined,
    library:
      c.library && grants.includes('library') && key ? { label: c.library.label, key } : undefined,
    projectMenu: grants.includes('projects') ? c.projectMenu : undefined,
    notices: c.notifications && grants.includes('notifications') && key ? sourceId(app) : undefined,
    skills: c.skills.length,
    servers: c.mcpServers.length,
    backend: !!manifest.runtime,
    previous: !!app.previous,
  };
}
let host: AppHost;
function list() {
  return host.list().map(info);
}
function changed(provider?: string) {
  for (const app of live.values())
    void app.checkConnections(provider).catch(() => console.warn('[apps] 连接刷新失败'));
  const apps = list();
  emit(appsContract, 'list', apps);
  return apps;
}

async function change(id: string, name: string, enabled: boolean, source: 'settings' | 'app') {
  const before = host.get(id);
  if (!before.manifest.permissions.includes(name)) return false;
  if (before.grants.includes(name) === enabled) return enabled;
  if (
    enabled &&
    !(await confirm('允许「' + before.manifest.name + '」使用此权限？', permissionLabel(name)))
  )
    return false;
  if (host.get(id) !== before) throw new Error('应用已变化，请重试');
  host.grant(id, name, enabled);
  // 管理页重新授权要刷新已启动的后端。应用自己申请时先保留正在等待响应的进程，只有激活时登记的来源必须重建。
  if (
    enabled &&
    before.enabled &&
    (source === 'settings' ||
      ['connections.provide', 'notifications', 'tasks', 'library', 'search'].includes(name))
  )
    host.setEnabled(id, true);
  changed();
  return enabled;
}

async function install(path?: string) {
  const files = path
    ? [path]
    : (
        await dialog.showOpenDialog({
          title: '安装应用',
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: 'Dela 应用', extensions: ['delaapp'] }],
        })
      ).filePaths;
  // 同批选中的登录应用先安装。每个发布者、权限清单仍逐个展示和确认。
  const entries = [];
  const ids = new Set<string>();
  for (const file of files) {
    const { manifest } = await inspectPackage(file);
    if (ids.has(manifest.id)) throw new Error('同一应用请只选择一个版本');
    ids.add(manifest.id);
    entries.push({ file, provides: !!manifest.contributes.connections });
  }
  for (const item of entries.sort((a, b) => Number(b.provides) - Number(a.provides)))
    await installOne(item.file);
  return list();
}

async function installOne(file: string) {
  const pkg = await inspectPackage(file);
  const { manifest, publisher } = pkg;
  const previous = host.list().find((item) => item.id === manifest.id);
  if (previous && previous.publisher !== publisher)
    throw new Error('发布密钥与原应用不符，已保留原版本');
  const code =
    !!manifest.runtime ||
    manifest.contributes.skills.length > 0 ||
    manifest.contributes.mcpServers.some((m) => !('url' in m));
  const detail = [
    manifest.id + ' · ' + (previous ? previous.manifest.version + ' → ' : '') + manifest.version,
    '签名指纹 ' + publisher,
    code
      ? '可在本机执行代码，拥有当前系统用户的文件与网络权限。只安装你信任的应用。'
      : '应用页面将在隔离环境中运行。',
    ...(manifest.contributes.skills.length || manifest.contributes.mcpServers.length
      ? [
          `${manifest.contributes.skills.length} 个 Skill · ${manifest.contributes.mcpServers.length} 个 MCP 服务。${previous?.agent === false ? '已关闭 Agent 访问。' : '允许本机 Agent 使用，工具结果可能发送给模型服务。'}`,
        ]
      : []),
    ...manifest.contributes.mcpServers.flatMap((m) => ('url' in m ? ['工具服务 ' + m.url] : [])),
    ...(manifest.contributes.startup ? ['允许在 Dela 启动时运行'] : []),
    ...(manifest.contributes.library?.linkOrigins ?? []).map(
      (origin) => '通过资料库打开匹配的文件链接 ' + origin,
    ),
    ...(manifest.browserOrigins ?? []).map((origin) => '登录站点 ' + origin),
    ...manifest.permissions.map(
      (p) =>
        (previous && !previous.manifest.permissions.includes(p) ? '新增 · ' : '') +
        permissionLabel(p),
    ),
  ].join('\n');
  if (!(await confirm((previous ? '更新' : '安装') + '「' + manifest.name + '」？', detail)))
    return list();
  if (host.list().find((item) => item.id === manifest.id) !== previous)
    throw new Error('应用已变化，请重新安装');
  host.install(pkg);
  changed();
}
function active(id: string) {
  const app = live.get(id);
  if (!app) throw new Error('应用未启用或已移除');
  return app;
}
function forPage(token: string) {
  return [...live.values()].find((app) => app.page()?.token === token);
}

export const appsModule = defineModule({
  id: 'apps',
  ipc: implement(appsContract, {
    list,
    install: () => install(),
    async references() {
      const results = await Promise.all(
        [...live.values()].map((app) => app.sources.references().catch(() => [])),
      );
      return results.flat();
    },
    library: ({ id, key, force }) => active(id).sources.list(key, !!force),
    async read({ id, key, entry }) {
      const { file, name } = await active(id).sources.file(key, entry);
      return readLocalDocument(
        file,
        name,
        'dela-resource://app-library/' + id + '/' + key + '/' + encodeURIComponent(entry),
      );
    },
    async exportToProject({ id, key, entry, parentId }) {
      const { file } = await active(id).sources.file(key, entry);
      const [result] = await importWorkspaceFiles(parentId, [file]);
      if (!result) throw new Error('无法复制应用资料');
      return result;
    },
    async update({ id, action, permission }) {
      const app = host.get(id);
      switch (action) {
        case 'enable':
        case 'disable':
          host.setEnabled(id, action === 'enable');
          break;
        case 'agentOn':
        case 'agentOff':
          host.setAgent(id, action === 'agentOn');
          break;
        case 'allow':
        case 'revoke':
          if (permission) await change(id, permission, action === 'allow', 'settings');
          return list();
        case 'rollback':
        case 'uninstall': {
          if (
            await confirm(
              (action === 'rollback' ? '回退' : '卸载') + '「' + app.manifest.name + '」？',
              action === 'rollback'
                ? '恢复至上一个版本，停止当前任务。'
                : '移除应用包和授权，保留应用数据、密钥和已导出的文件。',
            )
          ) {
            if (host.get(id) !== app) throw new Error('应用已变化，请重试');
            if (action === 'rollback') host.rollback(id);
            else host.uninstall(id);
          }
        }
      }
      return changed();
    },
    open: (target) => active(target.id).open(target),
    close: (token) => forPage(token)?.close(),
    request: ({ token, method, input }) => {
      const target = forPage(token);
      if (!target) throw new Error('应用页面已关闭');
      return target.request(method, input);
    },
  }),
  register() {
    registerResourceResolver('app-file', {
      schema: z.strictObject({ type: z.literal('app-file'), id: z.uuid() }),
      path: ({ id }) => appResource(id),
      async read(ref, offset, limit) {
        const file = await appResource(ref.id);
        return readDocument(ref, await readLocalResource(file, basename(file)), offset, limit);
      },
    });
    registerPreviewHost('app-library', async (request, url) => {
      const [, id, key, entry] = url.pathname.split('/');
      if (!id || !key || !entry) return new Response(null, { status: 404 });
      const { file } = await active(id).sources.file(key, decodeURIComponent(entry));
      return previewFileResponse(file, request);
    });
    registerPreviewHost('apps', async (request, url) => {
      const page = forPage(url.pathname.split('/')[1] ?? '')?.page();
      return page ? await page.serve(request, url) : new Response(null, { status: 404 });
    });
    host = new AppHost(join(hostPorts().paths.userData(), 'apps'), (app) => {
      const instance = activate(
        app,
        (name, enabled) => change(app.id, name, enabled, 'app'),
        () => {
          host.setEnabled(app.id, true);
          changed();
        },
        () => changed(app.id),
      );
      live.set(app.id, instance);
      return () => {
        live.delete(app.id);
        instance.dispose();
      };
    });
    try {
      host.load((id) => console.warn('应用未能通过校验', id));
    } catch {
      console.warn('无法读取已安装应用');
    }
  },
  start() {
    for (const [id, app] of live)
      void app.startup().catch(() => console.warn('[app]', id, '启动任务失败'));
    const path = process.argv
      .find((arg) => arg.startsWith('--install-app='))
      ?.slice('--install-app='.length);
    if (path)
      void install(path).catch(() => dialog.showErrorBox('安装失败', '请检查应用格式和签名。'));
    return () => host.close();
  },
  openLink(url) {
    if (!url.startsWith('https://app.dela.invalid/')) return false;
    const [, id, view, link] = new URL(url).pathname.split('/');
    if (id && view && link) emit(appsContract, 'navigate', { id, view, link });
    return true;
  },
});
