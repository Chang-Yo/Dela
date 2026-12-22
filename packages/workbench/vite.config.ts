import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { kynthosLicense, libraryBuild } from '../../scripts/library-build.ts';
import manifest from './package.json' with { type: 'json' };

export default defineConfig({
  server: { host: '127.0.0.1', cors: false },
  plugins: [react(), tailwindcss(), kynthosLicense()],
  build: libraryBuild(manifest),
});
