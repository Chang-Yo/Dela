import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { builtinModules, createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

interface SmokeConfig {
  external: (string | RegExp)[];
  timeout: number;
  minify?: boolean;
}

const smokes: Record<string, SmokeConfig> = {
  'library-smoke': { external: [], timeout: 60000 },
  'app-host-smoke': { external: ['node-pty', /^@earendil-works\//], timeout: 120000 },
  'apps-suite-smoke': { external: ['node-pty', /^@earendil-works\//], timeout: 180000 },
  'apps-smoke': { external: ['node-pty', /^@earendil-works\//], timeout: 60000 },
  'skills-smoke': { external: ['node-pty', /^@earendil-works\//], timeout: 60000 },
  'runtime-smoke': {
    external: ['node-pty', /^@earendil-works\//],
    timeout: 45000,
    minify: false,
  },
  // 宿主端口经终端模块入口引入了 node-pty，同样要留在 node_modules。
  'workspace-smoke': { external: ['node-pty', /^@earendil-works\//], timeout: 60000 },
  'recover-shuiyuan': { external: [], timeout: 600000 },
  'shuiyuan-upgrade-smoke': { external: ['node-pty', /^@earendil-works\//], timeout: 60000 },
  'remote-smoke': {
    external: [
      // 原生模块必须留在 node_modules：打进 bundle 后 node-pty 找不到自己的 prebuilds。
      'node-pty',
      /^@earendil-works\//,
    ],
    timeout: 180000,
    // 冒烟失败时要看真实函数名，压缩过的堆栈只有 a/b/e。
    minify: false,
  },
};

const name = process.argv[2] ?? '';
const smoke = smokes[name];
if (!smoke) {
  console.error(`未知冒烟：${name}（可选 ${Object.keys(smokes).join(' / ')}）`);
  process.exit(1);
}

// 根目录和桌面目录都能运行。先按调用者的工作目录解析相对路径，再在桌面目录构建和启动。
const inputPaths = [
  'apps-smoke',
  'apps-suite-smoke',
  'app-host-smoke',
  'recover-shuiyuan',
].includes(name);
const args = process.argv
  .slice(3)
  .map((value) => (inputPaths && value && !value.startsWith('-') ? resolve(value) : value));
process.chdir(resolve(import.meta.dirname, '..'));

if (name === 'app-host-smoke') {
  await build({
    configFile: false,
    envDir: false,
    build: {
      target: 'node24',
      outDir: '.tools',
      emptyOutDir: false,
      lib: {
        entry: 'scripts/fixtures/app-backend.ts',
        formats: ['cjs'],
        fileName: () => 'fixture-app.cjs',
      },
      rolldownOptions: { platform: 'node', external: [...builtinModules, /^node:/] },
    },
  });
}
await build({
  configFile: false,
  envDir: false,
  build: {
    target: 'node24',
    outDir: '.tools',
    emptyOutDir: false,
    ...(smoke.minify === false ? { minify: false } : {}),
    lib: {
      entry:
        name === 'recover-shuiyuan' ? '../../tools/upgrader/shuiyuan/cli.ts' : `scripts/${name}.ts`,
      formats: ['cjs'],
      fileName: () => `${name}.cjs`,
    },
    rolldownOptions: {
      platform: 'node',
      external: [
        'electron',
        'better-sqlite3',
        '@napi-rs/keyring',
        'turndown',
        ...smoke.external,
        ...builtinModules,
        /^node:/,
      ],
    },
  },
});
const require = createRequire(import.meta.url);
const recovery = name === 'recover-shuiyuan' || name === 'shuiyuan-upgrade-smoke';
const scratch =
  recovery || name === 'apps-suite-smoke' || name === 'app-host-smoke'
    ? mkdtempDisposableSync(join(tmpdir(), 'dela-smoke-'))
    : undefined;
try {
  const result = spawnSync(require('electron') as string, [`.tools/${name}.cjs`, ...args], {
    stdio: 'inherit',
    timeout: smoke.timeout,
    env: scratch
      ? { ...process.env, [recovery ? 'DELA_RECOVERY_TEMP' : 'DELA_SMOKE_TEMP']: scratch.path }
      : process.env,
  });
  if (result.error) console.error(result.error.message);
  process.exitCode = result.status ?? 1;
} finally {
  scratch?.remove();
}
