import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { dialog } from 'electron';
import { z } from 'zod';
import { digest } from '@dela-agent/sdk/signing';
import { saveJson, type ActiveApp } from '@dela-agent/app-host';
import { hostPorts } from '@dela-agent/platform/ports';
import {
  readCredential,
  writeCredential,
  removeCredential,
  hasCredential,
} from '@dela-agent/platform/data/credentials';
import type { Media } from './pages';

export interface ConnectionAccess {
  signal: AbortSignal;
  caller: string;
  publisher: string;
  media: (read: Media) => string;
}
export interface AppConnection {
  account(): Promise<string | null>;
  publisher: string;
  call(input: unknown, access: ConnectionAccess): Promise<unknown>;
}
export const connections = new Map<string, AppConnection>();
export function registerAppConnection(id: string, provider: AppConnection, signal?: AbortSignal) {
  if (connections.has(id)) throw new Error('连接已登记');
  connections.set(id, provider);
  signal?.addEventListener(
    'abort',
    () => {
      if (connections.get(id) === provider) connections.delete(id);
    },
    { once: true },
  );
}
export const permissionLabel = (p: string) =>
  (
    {
      'workspace.export': '导出文件到选定位置',
      'workspace.pickFile': '读取用户选择的文件',
      'editor.openDocument': '在编辑器打开文件',
      search: '读取全局搜索关键词以匹配本地记录',
      projects: '读取本地项目目录、创建新项目和刷新文件列表',
      'agent.files': '向本机 Agent 提供本应用内的文件',
      'workbench.openExternal': '打开浏览器中的 HTTPS 网页',
      'connections.provide': '为同一发布者的应用提供连接',
      'browser.session': '使用独立的登录窗口和加密保存的会话',
      tasks: '在待办中显示任务',
      notifications: '向通知中心提供消息',
      media: '在应用页面中播放媒体',
      library: '在资料库中提供文件',
      'agent.run': '启动本机 Agent 任务',
      secrets: '保存并读取本应用的密钥',
    } as Record<string, string>
  )[p] ?? p.replace('connections:', '使用连接 · ');

export async function confirm(message: string, detail: string) {
  const result = await dialog.showMessageBox({
    type: 'warning',
    title: 'Dela 应用',
    message,
    detail,
    buttons: ['取消', '允许'],
    cancelId: 0,
    defaultId: 0,
    noLink: true,
  });
  return result.response === 1;
}

export function requireGrant(app: ActiveApp, permission: string) {
  app.signal.throwIfAborted();
  if (!app.grants.includes(permission))
    throw new Error('应用未获授权，请在应用管理中允许「' + permissionLabel(permission) + '」');
}

const key = z.string().min(1).max(128);
const fields = z.object({ key, value: z.unknown().optional() });
export function privateFolder(app: ActiveApp, account: string) {
  const path = join(
    hostPorts().paths.userData(),
    'app-data',
    digest(JSON.stringify([app.publisher, app.id, account])),
  );
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}

export function storage(app: ActiveApp, account: string, method: string, input: unknown) {
  app.signal.throwIfAborted();
  const args = fields.parse(input);
  const name = digest(JSON.stringify([app.publisher, app.id, account, args.key]));
  if (method.startsWith('secrets.')) {
    requireGrant(app, 'secrets');
    const id = 'app-' + name;
    switch (method) {
      case 'secrets.has':
        return hasCredential(id);
      case 'secrets.get':
        return readCredential(id);
      case 'secrets.store':
        return writeCredential(
          id,
          z
            .string()
            .min(1)
            .max(256 * 1024)
            .parse(args.value),
        );
      case 'secrets.delete':
        return removeCredential(id);
    }
  }
  const path = join(privateFolder(app, account), name + '.json');
  switch (method) {
    case 'storage.get':
      return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
    case 'storage.delete':
      return rmSync(path, { force: true });
    case 'storage.set': {
      const body = JSON.stringify(args.value);
      if (!body || Buffer.byteLength(body) > 1024 * 1024) throw new Error('应用设置过大');
      return saveJson(path, args.value);
    }
  }
  throw new Error('未知存储操作');
}

export function createLink(app: ActiveApp, account: string, view: string, params: unknown) {
  const id = randomUUID();
  const path = join(privateFolder(app, account), 'link-' + id + '.json');
  saveJson(path, { view, params });
  return 'https://app.dela.invalid/' + app.id + '/' + view + '/' + id;
}
export function readLink(app: ActiveApp, account: string, view: string, id: string) {
  const path = join(privateFolder(app, account), 'link-' + z.uuid().parse(id) + '.json');
  if (!existsSync(path)) throw new Error('当前账号无法打开此引用，请切换回原账号');
  const link = JSON.parse(readFileSync(path, 'utf8'));
  if (link.view !== view) throw new Error('引用目标无效');
  return link.params;
}
