import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ActiveApp } from '@dela-agent/app-host';
import { digest } from '@dela-agent/sdk/signing';
import { registerSearchProvider } from '../../../../../../host/search';
import { searchHit, notice, taskGroup, task, libraryEntry } from '@dela-agent/sdk/contributions';
import {
  registerNoticeSource,
  saveNotificationRefresh,
  upsertNotification,
  existingNotifications,
  hasNotificationBaseline,
  systemNotifyItem,
  publishNotificationState,
  refreshMessages,
} from '../../../../../../host/messages';
import { registerTaskSource, notifyTaskSourceChange } from '../../../../../../host/tasks';
import { todoTimeSchema } from '../../../../../../host/tasks/contract';
import { registerAppConnection, requireGrant, type ConnectionAccess } from './access';
import { appFilePath } from './files';

type Provide = (method: string, input?: unknown) => Promise<unknown>;
export function sourceId(app: { id: string; publisher: string }) {
  return 'app-' + digest(app.publisher + ':' + app.id).slice(0, 24);
}

export function contributions(app: ActiveApp, provide: Provide, changed: () => void) {
  const {
    manifest: { contributes: c },
    signal,
  } = app;
  const source = sourceId(app);
  let owner: string | null = null;
  let version = 0;
  const current = () => (signal.aborted ? null : owner);
  const notices =
    c.notifications && app.grants.includes('notifications') ? c.notifications : undefined;
  const tasks = c.tasks && app.grants.includes('tasks') ? c.tasks : undefined;
  const search = c.search && app.grants.includes('search') ? c.search : undefined;
  const library = c.library && app.grants.includes('library') ? c.library : undefined;
  const recipients = new Map<string, ConnectionAccess>();
  async function readAccount(name?: string) {
    const result = z
      .string()
      .min(1)
      .max(512)
      .nullable()
      .parse(await provide('account', name ? { name } : undefined));
    signal.throwIfAborted();
    return result ? digest(JSON.stringify([source, result])) : null;
  }
  function check(key: string | null) {
    signal.throwIfAborted();
    if (!key || key !== current()) throw new Error('应用账号已变化，请重新打开');
  }
  async function read(method: string, input?: unknown) {
    const key = current();
    check(key);
    const value = await provide(method, input);
    check(key);
    return value;
  }
  if (c.connections && app.grants.includes('connections.provide')) {
    for (const name of c.connections)
      registerAppConnection(
        app.id + '/' + name,
        {
          publisher: app.publisher,
          account: () => readAccount(name),
          async call(input, access) {
            const recipient = randomUUID();
            recipients.set(recipient, access);
            try {
              const value = await provide('connection.call', {
                name,
                caller: access.caller,
                input,
                recipient,
              });
              signal.throwIfAborted();
              access.signal.throwIfAborted();
              return value;
            } finally {
              recipients.delete(recipient);
            }
          },
        },
        signal,
      );
  }
  if (search)
    registerSearchProvider(
      {
        id: source,
        label: search.label,
        icon: search.icon ?? 'file',
        async search(query, limit) {
          if (!current()) return [];
          let timeout: ReturnType<typeof setTimeout> | undefined;
          try {
            const data = await Promise.race([
              read('search.query', { query, limit }),
              new Promise((resolve) => {
                timeout = setTimeout(() => resolve([]), 1200);
              }),
            ]);
            const rows = z.array(searchHit).max(limit).parse(data);
            return rows.map(({ id, title, subtitle, params }) => ({
              id,
              title,
              subtitle: subtitle ?? null,
              target: { page: 'application' as const, id: app.id, view: search.view, params },
            }));
          } catch {
            return [];
          } finally {
            clearTimeout(timeout);
          }
        },
      },
      signal,
    );
  if (notices)
    registerNoticeSource(
      {
        id: source,
        account: current,
        async refresh(key, force) {
          check(key);
          const rows = z
            .array(notice)
            .max(200)
            .parse(await read('notifications.pull', { force }));
          check(key);
          const existing = existingNotifications(source, key);
          const notify = hasNotificationBaseline(source, key);
          for (const row of rows) {
            const id = [source, key, row.id].join(':');
            const href = { params: row.params, group: row.group };
            upsertNotification(
              source,
              key,
              id,
              row.title,
              row.body,
              row.createdAt,
              href,
              row.category,
              row.count,
              row.readAt,
            );
            if (
              notify &&
              !row.readAt &&
              (!existing.has(id) || (row.count ?? 1) > existing.get(id)!)
            )
              systemNotifyItem({ id, source, title: row.title, href }, row.body);
          }
          saveNotificationRefresh(source, key, null);
        },
        link: ({ params, group }) => ({
          target: { page: 'application', id: app.id, view: notices.view, params },
          group: typeof group === 'string' ? source + ':' + group : undefined,
        }),
        async markRead(id, key) {
          check(key);
          const prefix = source + ':' + key + ':';
          if (!id.startsWith(prefix)) throw new Error('此通知不属于当前应用');
          await read('notifications.read', { id: id.slice(prefix.length) });
        },
        async markAllRead(key) {
          check(key);
          await read('notifications.read', { id: null });
        },
      },
      signal,
    );
  if (tasks)
    registerTaskSource(
      {
        ...tasks,
        id: source,
        agent: app.agent,
        owner: current,
        async groups() {
          return z
            .array(taskGroup)
            .max(1000)
            .parse(await read('tasks.groups'));
        },
        async tasks(group) {
          return z
            .array(task.extend({ time: todoTimeSchema.nullable() }))
            .max(10000)
            .parse(await read('tasks.list', group));
        },
      },
      signal,
    );

  async function invalidate() {
    if (!notices && !tasks && !library && !search) return;
    const at = ++version;
    const next = await readAccount().catch(() => null);
    if (at !== version || signal.aborted) return;
    owner = next;
    changed();
    if (tasks) notifyTaskSourceChange(!!next);
    if (notices) {
      publishNotificationState();
      if (next)
        void refreshMessages(false, [source])
          .then(publishNotificationState)
          .catch(() => {});
    }
  }
  // At startup the host has to finish registering all apps before asking one for its identity.
  queueMicrotask(() => {
    if (!signal.aborted) void invalidate();
  });
  return {
    current,
    invalidate,
    recipients,
    async references() {
      const key = current();
      if (!key || !library?.references || !app.agent || !app.grants.includes('agent.files'))
        return [];
      const rows = z
        .array(
          z.object({
            path: z.string().min(1).max(4096),
            title: z.string().trim().min(1).max(4096),
          }),
        )
        .max(10000)
        .parse(await read('library.references'));
      const refs: { path: string; title: string }[] = [];
      for (let start = 0; start < rows.length; start += 32) {
        check(key);
        const files = await Promise.all(
          rows.slice(start, start + 32).map(async (row) => {
            try {
              return { path: await appFilePath(app, row.path), title: row.title };
            } catch {
              return null;
            }
          }),
        );
        for (const file of files) if (file) refs.push(file);
      }
      check(key);
      return refs;
    },
    async list(key: string, force: boolean) {
      requireGrant(app, 'library');
      if (!library) throw new Error('应用没有提供资料');
      check(key);
      const items = z
        .array(libraryEntry)
        .max(100000)
        .parse(await read('library.list', { force }));
      for (const item of items) {
        if (!item.links) continue;
        item.links = item.links.filter((link) => {
          const url = new URL(link);
          return (
            item.kind === 'file' &&
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash &&
            library.linkOrigins?.includes(url.origin)
          );
        });
      }
      const nodes = new Map(items.map((item) => [item.id, item]));
      if (nodes.size !== items.length) throw new Error('资料目录包含重复标识');
      const visited = new Set<string>();
      for (const item of items) {
        const path = new Set<string>();
        let node = item;
        while (node.parentId !== null && !visited.has(node.id)) {
          if (path.has(node.id)) throw new Error('资料目录包含循环引用');
          path.add(node.id);
          const parent = nodes.get(node.parentId);
          if (parent?.kind !== 'folder') throw new Error('资料目录不完整');
          node = parent;
        }
        for (const id of path) visited.add(id);
      }
      return items;
    },
    async file(key: string, id: string) {
      requireGrant(app, 'library');
      if (!library) throw new Error('应用没有提供资料');
      check(key);
      const { path, name } = z
        .object({ path: z.string(), name: z.string().min(1).max(512) })
        .parse(await read('library.read', { id }));
      const file = await appFilePath(app, path);
      check(key);
      return { file, name };
    },
  };
}
