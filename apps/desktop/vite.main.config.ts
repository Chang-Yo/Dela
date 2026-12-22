import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

function prepareMacosIcons(outputDirectory: string) {
  if (process.platform !== 'darwin') return;
  mkdirSync(outputDirectory, { recursive: true });
  // 与系统图标的可见底板对齐：1024 画布中主体占 824，四周各留 100 透明像素。
  for (const name of ['white', 'black']) {
    const filename = `Dela_${name}_bg.png`;
    const destination = resolve(outputDirectory, filename);
    execFileSync(
      '/usr/bin/sips',
      ['-z', '824', '824', resolve('../../assets', filename), '--out', destination],
      { stdio: 'pipe' },
    );
    execFileSync('/usr/bin/sips', ['-p', '1024', '1024', destination, '--out', destination], {
      stdio: 'pipe',
    });
  }
}

export default defineConfig({
  envDir: false,
  plugins: [
    {
      name: 'desktop-icons',
      buildStart() {
        for (const name of ['white', 'black']) {
          const fileName = `Dela_${name}_bg.png`;
          const path = resolve('../../assets', fileName);
          this.addWatchFile(path);
          this.emitFile({
            type: 'asset',
            fileName: `assets/${fileName}`,
            source: readFileSync(path),
          });
        }
      },
      writeBundle(output) {
        prepareMacosIcons(resolve(output.dir!, 'icons'));
      },
    },
  ],
  build: {
    target: 'node24',
    outDir: 'out/main',
    lib: { entry: 'src/main/bootstrap.ts', formats: ['cjs'], fileName: () => 'index.cjs' },
    rolldownOptions: {
      platform: 'node',
      external: [
        'electron',
        'electron-updater',
        /^@earendil-works\//,
        'quickjs-wasi',
        'better-sqlite3',
        '@napi-rs/keyring',
        'node-pty',
        ...builtinModules,
        /^node:/,
      ],
    },
  },
});
