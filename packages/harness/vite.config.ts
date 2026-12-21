import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const dependencies = Object.keys(manifest.dependencies);

export default defineConfig({
  envDir: false,
  build: {
    target: 'node24',
    sourcemap: true,
    minify: false,
    lib: {
      entry: {
        index: 'src/node/index.ts',
        cli: 'src/node/cli.ts',
        demo: 'src/node/demo.ts',
        'harness-dev': 'src/node/harness-dev.ts',
        'echo-server': 'src/capabilities/test/echo-server.ts',
      },
      formats: ['cjs'],
      fileName: (_format, name) => name + '.cjs',
    },
    rolldownOptions: {
      platform: 'node',
      external: (id) =>
        id.startsWith('node:') ||
        dependencies.some((dep) => id === dep || id.startsWith(dep + '/')),
      output: { chunkFileNames: '[name]-[hash].cjs' },
    },
  },
});
