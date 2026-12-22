import { build } from 'vite';
import { builtinModules, createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export async function buildApp(license?: string) {
  if (!existsSync('dela.app.json') || !existsSync('src/server/index.ts'))
    throw new Error('请在包含 dela.app.json 和 src/server/index.ts 的应用目录运行');
  await build({
    configFile: false,
    envDir: false,
    build: {
      target: 'node24',
      outDir: 'dist',
      license: { fileName: 'server-licenses.txt' },
      emptyOutDir: true,
      lib: { entry: 'src/server/index.ts', formats: ['cjs'], fileName: () => 'server.cjs' },
      rolldownOptions: {
        platform: 'node',
        external: [...builtinModules, /^node:/],
        output: { codeSplitting: false },
      },
    },
  });
  if (existsSync('src/view/index.html'))
    await build({
      configFile: false,
      envDir: false,
      root: 'src/view',
      base: './',
      plugins: [react(), tailwindcss()],
      build: {
        outDir: resolve('dist/view'),
        emptyOutDir: true,
        target: 'es2023',
        license: { fileName: 'view-licenses.txt' },
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [
                { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
              ],
            },
          },
        },
      },
    });

  if (license) await copyFile(license, 'dist/LICENSE.txt');
  else if (existsSync('LICENSE')) await copyFile('LICENSE', 'dist/LICENSE.txt');
  if (!existsSync('src/view/index.html')) return;
  const localRequire = createRequire(resolve('package.json'));
  let ui: string;
  try {
    ui = localRequire.resolve('@kynthos/ui/package.json');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND') return;
    throw error;
  }
  await copyFile(resolve(dirname(ui), 'LICENSE'), 'dist/kynthos-license.txt');
}
