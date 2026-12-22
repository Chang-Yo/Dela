import { delimiter, resolve } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    __FILE_ICONS_DIR__: JSON.stringify(
      resolve('apps/desktop/node_modules/material-icon-theme/icons').replaceAll('\\', '/'),
    ),
  },
  test: {
    setupFiles: ['packages/harness/src/test/host-mock.ts'],
    // 单元测试不启动 Electron，也需能找到应用随包分发的搜索工具。
    env: {
      DELA_TEST_APP_ROOT: resolve('apps/desktop'),
      PATH: [
        resolve('vendor/bin', process.platform === 'darwin' ? `darwin-${process.arch}` : ''),
        process.env.PATH ?? '',
      ].join(delimiter),
    },
    exclude: [
      ...configDefaults.exclude,
      '**/dist/**',
      '**/out/**',
      '**/.{idea,cache,output,temp}/**',
      '.tools/**',
      'output/playwright/**',
      '**/*.remote.test.ts',
    ],
  },
});
