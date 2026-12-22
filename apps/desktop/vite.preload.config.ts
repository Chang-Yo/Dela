import { defineConfig } from 'vite';

export default defineConfig({
  envDir: false,
  build: {
    target: 'chrome152',
    outDir: 'out/preload',
    lib: {
      entry: { index: 'src/preload/index.ts', editor: 'src/preload/editor.ts' },
      formats: ['cjs'],
      fileName: (_format, name) => name + '.cjs',
    },
    rolldownOptions: { external: ['electron'] },
  },
});
