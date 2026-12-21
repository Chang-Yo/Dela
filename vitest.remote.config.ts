import { defineConfig } from 'vitest/config';

// 真机套件通过 DELA_REMOTE_HOST 连接测试主机，独立于默认单元测试。
export default defineConfig({
  test: {
    include: ['src/**/*.remote.test.ts'],
    globalSetup: ['src/modules/remotes/main/test/remote-host.setup.ts'],
    setupFiles: ['packages/harness/src/test/host-mock.ts'],
    // 各套用例共用同一台主机的 helper 通道和临时目录，必须串行执行。
    fileParallelism: false,
    testTimeout: 240_000,
  },
});
