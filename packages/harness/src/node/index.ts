import { randomUUID } from 'node:crypto';
import { basename, join, resolve, sep } from 'node:path';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { z } from 'zod';
import { provideHostPorts, type HostPorts, type SqlDatabase } from '@dela-agent/platform/ports';
import { AGENT_PROTOCOL_VERSION } from '@dela-agent/platform/protocol/agent';
import { DatabaseSync } from 'node:sqlite';
import { initializeDatabase, remoteSchema } from '../data/schema';
import { agentProtocol } from '../agent/protocol';
import { shutdownSessions } from '../agent/session/run';
import { preloadPi } from '../agent/session/store';
import { createToolLog } from '../harness/tool-log';

function unavailable(): never {
  throw new Error('当前 Node 宿主未提供此能力');
}

let active = false;

function bindProject(root: string, directory: string) {
  const path = realpathSync(directory);
  if (!statSync(path).isDirectory()) throw new Error('项目路径必须是目录');
  const data = realpathSync(root);
  if (data === path || data.startsWith(path + sep) || path.startsWith(data + sep) || path === sep)
    throw new Error('项目和数据目录不能互相包含');
  const file = join(root, 'project.json');
  const expected = process.env.DELA_EXPECTED_PROJECT;
  if (!existsSync(file)) {
    if (expected) throw new Error('已绑定项目不存在');
    if (existsSync(join(root, 'dela.db'))) throw new Error('请为远程项目使用独立数据目录');
    writeFileSync(file, JSON.stringify({ id: randomUUID(), path }), {
      flag: 'wx',
      mode: 0o600,
      flush: true,
    });
  }
  const stored = z
    .object({ id: z.uuid(), path: z.string() })
    .parse(JSON.parse(readFileSync(file, 'utf8')));
  if (stored.path !== path || (expected && stored.id !== expected))
    throw new Error('数据目录已绑定到其他项目');
  return { ...stored, name: basename(path) };
}

/** 一进程只装载一份配置和数据库。客户端断开只移除监听，进程退出才调用 close。 */
export async function startHarness(
  options: Parameters<typeof import('../../index.cjs').startHarness>[0] & {
    confirmCommand?: HostPorts['confirmCommand'];
    recordTool?: HostPorts['recordTool'];
  },
): ReturnType<typeof import('../../index.cjs').startHarness> {
  if (active) throw new Error('本进程已有 Harness 在运行');
  const root = resolve(options.data);
  const home = join(root, 'home');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const project = options.project ? bindProject(root, options.project) : null;
  if (!project && existsSync(join(root, 'project.json'))) throw new Error('此数据目录需要指定项目');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  // Node 运行包自带 SQLite，不要求服务器额外安装与预编译插件匹配的 C++ 运行库。
  const sqlite = new DatabaseSync(join(root, 'dela.db'), { timeout: 5000 });
  const db: SqlDatabase = {
    prepare: (sql) => sqlite.prepare(sql),
    exec: (sql) => sqlite.exec(sql),
    transaction:
      (fn) =>
      (...args) => {
        sqlite.exec('SAVEPOINT dela_transaction');
        try {
          const result = fn(...args);
          sqlite.exec('RELEASE dela_transaction');
          return result;
        } catch (error) {
          if (sqlite.isTransaction)
            sqlite.exec('ROLLBACK TO dela_transaction; RELEASE dela_transaction');
          throw error;
        }
      },
  };
  provideHostPorts({
    offlineModelCatalog: true,
    confirmCommand: options.confirmCommand,
    recordTool: options.recordTool ?? createToolLog(join(root, 'diagnostics')),
    paths: {
      userData: () => root,
      home: () => home,
      storage: () => root,
      temp: () => root,
      documents: () => root,
      bundled: (name) =>
        name === 'node-modules' ? join(__dirname, '..', 'node_modules') : join(root, name),
      setStorage: unavailable,
      bash: () => (process.platform === 'win32' ? 'bash' : '/bin/bash'),
    },
    database: () => db,
    projects: {
      find: (id) => (project?.id === id ? project : null),
      local: () => (project ? [project] : []),
      remoteOf: () => null,
    },
    workspaceClient: () => null,
    secrets: { read: () => null, write: unavailable, remove: unavailable },
    notifier: { notifyRunFinished() {}, show: unavailable },
    imageCodec: { previewDataUrl: () => null },
    desktop: {
      pickFiles: unavailable,
      pickSavePath: unavailable,
      reveal: unavailable,
      open: unavailable,
      trash: unavailable,
      sendToWindows: unavailable,
    },
    network: { fetch: options.offline ? unavailable : fetch },
    broadcaster: {
      subscribe: unavailable,
      send: (channel, payload) => options.onEvent?.(channel, payload),
    },
  });
  active = true;
  try {
    initializeDatabase(db, project ? [{ id: 'remote', schema: remoteSchema }] : []);
    // 只有拿到项目独占地址的新进程才会走到这里。保留已登记的请求，绝不回放。
    if (project)
      db.exec(
        "UPDATE remote_requests SET status='interrupted' WHERE status IN ('pending','running','waiting_input')",
      );
    await preloadPi();
  } catch (error) {
    sqlite.close();
    active = false;
    throw error;
  }
  let closed = false;
  return {
    version: AGENT_PROTOCOL_VERSION,
    projectId: project?.id ?? null,
    call(name: string, input: unknown) {
      if (closed) throw new Error('Harness 已关闭');
      return agentProtocol.call(name, input);
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        await shutdownSessions(3000);
      } finally {
        sqlite.close();
        active = false;
      }
    },
  };
}
