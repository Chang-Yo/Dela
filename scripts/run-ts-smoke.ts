import { build } from 'vite';
import { builtinModules, createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

interface SmokeConfig {
  external: (string | RegExp)[];
  timeout: number;
  minify?: boolean;
}

const smokes: Record<string, SmokeConfig> = {
  'harness-dev': {
    external: [/^@earendil-works\//, 'quickjs-wasi'],
    minify: false,
    timeout: 90000,
  },
  'skills-smoke': { external: ['node-pty', /^@earendil-works\//], timeout: 60000 },
  'runtime-smoke': {
    external: ['node-pty', /^@earendil-works\//],
    timeout: 45000,
    minify: false,
  },
  // 宿主端口经终端模块入口引入了 node-pty，同样要留在 node_modules。
  'workspace-smoke': { external: ['node-pty', /^@earendil-works\//], timeout: 60000 },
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

await build({
  configFile: false,
  envDir: false,
  build: {
    target: 'node24',
    sourcemap: name === 'harness-dev',
    outDir: '.tools',
    emptyOutDir: false,
    ...(smoke.minify === false ? { minify: false } : {}),
    lib: {
      entry: `scripts/${name}.ts`,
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
if (name === 'harness-dev') {
  const args = process.argv.slice(3);
  const { values } = parseArgs({
    args,
    options: {
      demo: { type: 'boolean' },
      debug: { type: 'boolean' },
      resume: { type: 'boolean' },
      interactive: { type: 'boolean' },
      stats: { type: 'boolean' },
      export: { type: 'boolean' },
      desktop: { type: 'boolean' },
    },
  });
  if (
    values.demo &&
    (values.resume || values.desktop || values.interactive || values.stats || values.export)
  )
    throw new Error('--demo 只支持与 --debug 组合');
  if (values.desktop && !values.stats && !values.export)
    throw new Error('--desktop 仅用于 --stats 或 --export');
  const demo = args.includes('--demo') || (!process.stdin.isTTY && !args.length);
  const dir = resolve('.tools/harness');
  mkdirSync(dir, { recursive: true });
  const root = demo ? mkdtempSync(join(dir, 'demo-')) : join(dir, 'dev');
  const home = join(root, 'home');
  mkdirSync(home, { recursive: true });
  const logDir = args.includes('--desktop')
    ? join(homedir(), '.dela', 'diagnostics')
    : join(root, 'diagnostics');
  for (const phase of demo ? ['--begin', '--reopen'] : ['--interactive']) {
    const child = spawnSync(
      process.execPath,
      [
        '--enable-source-maps',
        ...(args.includes('--debug') ? ['--inspect-brk=127.0.0.1:0'] : []),
        '.tools/harness-dev.cjs',
        phase,
        root,
        logDir,
        ...args,
      ],
      {
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          PI_CODING_AGENT_DIR: join(root, 'pi'),
          PI_OFFLINE: '1',
        },
        stdio: 'inherit',
        timeout: demo && !values.debug ? smoke.timeout : undefined,
      },
    );
    if (child.error) throw child.error;
    if (child.status !== 0) process.exit(child.status ?? 1);
  }
  process.exit(0);
}
const require = createRequire(import.meta.url);
const result = spawnSync(require('electron') as string, [`.tools/${name}.cjs`], {
  stdio: 'inherit',
  timeout: smoke.timeout,
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
