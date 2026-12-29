import { existsSync, readdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, resolve } from 'node:path';
import { build, type Rolldown } from 'vite';

export async function buildMcp(watch = false): Promise<Rolldown.RolldownWatcher[]> {
  const root = 'src/sjtu';
  if (!existsSync(root)) return [];
  const entry: Record<string, string> = {};
  for (const name of readdirSync(root)) {
    const file = join(root, name, 'main/agent/run.ts');
    if (existsSync(file)) entry[name] = file;
  }
  if (!Object.keys(entry).length) return [];
  const result = await build({
    configFile: false,
    envDir: false,
    resolve: { conditions: ['node', 'module', 'production'], mainFields: ['module', 'main'] },
    define: { 'process.env.ELECTRON_RUN_AS_NODE': JSON.stringify('1') },
    build: {
      target: 'node24',
      outDir: 'out/mcp',
      watch: watch ? {} : null,
      lib: { entry, formats: ['cjs'], fileName: (_, name) => `${name}.cjs` },
      rolldownOptions: {
        external: [
          'electron',
          'better-sqlite3',
          '@napi-rs/keyring',
          'turndown',
          'imapflow',
          ...builtinModules,
          /^node:/,
        ],
      },
    },
  });
  if (!watch) return [];
  const watcher = result as Rolldown.RolldownWatcher;
  try {
    await new Promise<void>((resolve, reject) => {
      const ready = (event: Rolldown.RolldownWatcherEvent) => {
        if (event.code === 'ERROR') reject(event.error);
        if (event.code === 'END') {
          watcher.off('event', ready);
          resolve();
        }
      };
      watcher.on('event', ready);
    });
    return [watcher];
  } catch (error) {
    await watcher.close();
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename)
  await buildMcp(process.argv.includes('--watch'));
