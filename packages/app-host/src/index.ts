import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { appId, permission, type AppManifest } from '@dela-agent/sdk/manifest';
import { readInstalled, unpack, type AppPackage } from './package.js';

export { inspectPackage, type AppPackage } from './package.js';
export { AppProcess, openPipe } from './runtime.js';
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const state = z.strictObject({
  id: appId,
  publisher: fingerprint,
  revision: fingerprint,
  previous: fingerprint.optional(),
  enabled: z.boolean(),
  agent: z.boolean(),
  grants: z.array(permission),
});
type State = z.infer<typeof state>;
export interface InstalledApp extends State {
  manifest: AppManifest;
  directory: string;
  files: ReadonlySet<string>;
}
export type ActiveApp = InstalledApp & { signal: AbortSignal };
type Lifetime = { controller: AbortController; dispose: () => void };

export function saveJson(path: string, value: unknown) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export class AppHost {
  private readonly apps = new Map<string, InstalledApp>();
  private readonly running = new Map<string, Lifetime>();
  private readonly index: string;

  constructor(
    private readonly root: string,
    private readonly attach: (app: ActiveApp) => () => void,
  ) {
    this.index = join(root, 'apps.json');
  }

  load(onError: (id: string) => void) {
    if (!existsSync(this.index)) return;
    const entries = z.array(z.unknown()).parse(JSON.parse(readFileSync(this.index, 'utf8')));
    for (const raw of entries) {
      const item = state.safeParse(raw);
      if (!item.success) {
        onError('');
        continue;
      }
      try {
        if (this.apps.has(item.data.id)) throw new Error('应用重复');
        const app = this.resolve(item.data);
        this.apps.set(app.id, app);
        try {
          this.start(app);
        } catch {
          app.enabled = false;
          onError(item.data.id);
        }
      } catch {
        onError(item.data.id);
      }
    }
  }

  list() {
    return [...this.apps.values()];
  }
  get(id: string) {
    const app = this.apps.get(id);
    if (!app) throw new Error('未安装此应用');
    return app;
  }

  private location(revision: string) {
    return join(this.root, 'versions', fingerprint.parse(revision));
  }

  private resolve(saved: State): InstalledApp {
    const directory = this.location(saved.revision);
    const { manifest, files, publisher, revision } = readInstalled(directory);
    if (publisher !== saved.publisher || revision !== saved.revision || manifest.id !== saved.id)
      throw new Error('安装文件已变更，请重新安装');
    return {
      ...saved,
      grants: saved.grants.filter((p) => manifest.permissions.includes(p)),
      directory,
      manifest,
      files: new Set(files.keys()),
    };
  }

  private start(app: InstalledApp) {
    if (!app.enabled) return;
    const controller = new AbortController();
    try {
      const dispose = this.attach({ ...app, signal: controller.signal });
      this.running.set(app.id, { controller, dispose });
    } catch (error) {
      controller.abort();
      throw error;
    }
  }

  private stop(id: string) {
    const life = this.running.get(id);
    this.running.delete(id);
    life?.controller.abort();
    life?.dispose();
  }

  private persist() {
    saveJson(
      this.index,
      this.list().map(({ id, publisher, revision, previous, enabled, agent, grants }) =>
        state.parse({ id, publisher, revision, previous, enabled, agent, grants }),
      ),
    );
  }

  private apply(id: string, next?: InstalledApp) {
    const old = this.apps.get(id);
    this.stop(id);
    try {
      if (next) {
        this.start(next);
        this.apps.set(id, next);
      } else this.apps.delete(id);
      this.persist();
    } catch (error) {
      this.stop(id);
      if (old) {
        this.apps.set(id, old);
        this.start(old);
      } else this.apps.delete(id);
      throw error;
    }
  }

  install(pkg: AppPackage) {
    const { publisher, revision, manifest } = pkg;
    const id = appId.parse(manifest.id);
    const current = this.apps.get(id);
    if (current && publisher !== current.publisher)
      throw new Error('发布密钥已变化，无法覆盖原应用');
    const target = this.location(revision);
    if (!existsSync(target)) {
      mkdirSync(join(this.root, 'versions'), { recursive: true, mode: 0o700 });
      const staging = join(this.root, 'install-' + randomUUID());
      try {
        unpack(staging, pkg);
        renameSync(staging, target);
      } finally {
        rmSync(staging, { recursive: true, force: true });
      }
    }
    const previous = current?.revision === revision ? current.previous : current?.revision;
    const grants = manifest.permissions.filter(
      (p) => !current || !current.manifest.permissions.includes(p) || current.grants.includes(p),
    );
    this.apply(
      id,
      this.resolve({
        id,
        publisher,
        revision,
        previous,
        enabled: current?.enabled ?? true,
        agent: current?.agent ?? true,
        grants,
      }),
    );
    if (current?.previous && ![previous, revision].includes(current.previous))
      this.discard(current.previous);
  }

  setEnabled(id: string, enabled: boolean) {
    const app = this.get(id);
    this.apply(id, this.resolve({ ...app, enabled }));
  }
  setAgent(id: string, agent: boolean) {
    const app = this.get(id);
    this.apply(id, this.resolve({ ...app, agent }));
  }

  grant(id: string, name: string, enabled: boolean) {
    const app = this.get(id);
    if (!app.manifest.permissions.includes(name)) throw new Error('应用没有声明这项权限');
    if (app.grants.includes(name) === enabled) return;
    if (!enabled) {
      this.apply(id, { ...app, grants: app.grants.filter((g) => g !== name) });
      return;
    }
    // 请求许可的页面和进程仍在等待结果。只在撤权时中断它们。
    app.grants.push(name);
    try {
      this.persist();
    } catch (error) {
      app.grants.pop();
      throw error;
    }
  }

  rollback(id: string) {
    const app = this.get(id);
    if (!app.previous) throw new Error('没有可恢复的旧版本');
    this.apply(id, this.resolve({ ...app, previous: app.revision, revision: app.previous }));
  }

  private discard(revision: string) {
    if (this.list().some((app) => app.revision === revision || app.previous === revision)) return;
    rmSync(this.location(revision), { recursive: true, force: true, maxRetries: 3 });
  }

  uninstall(id: string) {
    const app = this.get(id);
    this.apply(id);
    this.discard(app.revision);
    if (app.previous) this.discard(app.previous);
  }
  close() {
    for (const id of this.running.keys()) this.stop(id);
  }
}
