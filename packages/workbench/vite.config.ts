import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import manifest from './package.json' with { type: 'json' };

const external = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies });
export default defineConfig({
  server: { host: '127.0.0.1', cors: false },
  plugins: [react(), tailwindcss()],
  build: {
    license: { fileName: 'licenses.txt' },
    lib: { entry: 'src/browser.ts', formats: ['es'], fileName: 'index', cssFileName: 'style' },
    rolldownOptions: {
      external: (id) =>
        external.some((pkg) => id === pkg || id.startsWith(pkg + '/')) && !id.endsWith('.css'),
    },
  },
});
