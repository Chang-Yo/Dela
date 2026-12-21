import { defineConfig } from 'vite';

export default defineConfig({
  envDir: false,
  build: {
    target: 'chrome152',
    outDir: 'out/preload',
    lib: {
      entry: { index: 'src/app/preload/index.ts', editor: 'src/app/preload/editor.ts' },
      formats: ['cjs'],
      fileName: (_format, name) => name + '.cjs',
    },
    rolldownOptions: { external: ['electron'] },
  },
});
