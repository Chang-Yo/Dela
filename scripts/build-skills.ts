import { existsSync, globSync, readdirSync, unlinkSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, resolve } from 'node:path';
import { build, type Rolldown } from 'vite';

export async function buildSkills(watch = false): Promise<Rolldown.RolldownWatcher[]> {
  const watchers: Rolldown.RolldownWatcher[] = [];
  const pending = new Set(globSync('out/skills/*/scripts/run.cjs').map((path) => resolve(path)));
  try {
    for (const area of ['src/modules', 'src/sjtu', 'extensions']) {
      if (!existsSync(area)) continue;
      for (const name of readdirSync(area)) {
        const entry = join(area, name, 'main/agent/skill/scripts/run.ts');
        if (!existsSync(entry)) continue;
        pending.delete(resolve('out/skills', name, 'scripts/run.cjs'));
        const result = await build({
          configFile: false,
          envDir: false,
          define: { 'process.env.ELECTRON_RUN_AS_NODE': JSON.stringify('1') },
          build: {
            target: 'node24',
            outDir: `out/skills/${name}/scripts`,
            watch: watch ? {} : null,
            lib: { entry, formats: ['cjs'], fileName: () => 'run.cjs' },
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
              output: { codeSplitting: false },
            },
          },
        });
        if (watch) {
          const watcher = result as Rolldown.RolldownWatcher;
          watchers.push(watcher);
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
        }
      }
    }

    // 复用构建目录时，已移除的扩展没有入口让 Vite 清理上次生成的脚本。
    for (const script of pending) unlinkSync(script);
    return watchers;
  } catch (error) {
    await Promise.allSettled(watchers.map((watcher) => watcher.close()));
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename)
  await buildSkills(process.argv.includes('--watch'));
