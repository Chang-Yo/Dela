// 在仓库外安装实际发给 Node 宿主的包。干净目录没有工作区链接，也不继承桌面的模块查找路径。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const pnpm = process.env.npm_execpath;
assert(pnpm, '请使用 pnpm smoke:harness');
const scratch = mkdtempSync(join(tmpdir(), 'dela-install-'));
const clean = { ...process.env };
delete clean.NODE_PATH;
delete clean.NODE_OPTIONS;
const isolated = { cwd: scratch, env: clean, stdio: 'inherit' } as const;

try {
  execFileSync(pnpm, ['--filter', '@dela-agent/harness', 'pack', '--pack-destination', scratch], {
    stdio: 'inherit',
  });
  const tarball = readdirSync(scratch).find((file) => file.endsWith('.tgz'));
  assert(tarball);
  writeFileSync(
    join(scratch, 'package.json'),
    JSON.stringify({
      private: true,
      dependencies: { '@dela-agent/harness': 'file:./' + tarball },
    }),
  );
  writeFileSync(
    join(scratch, 'pnpm-workspace.yaml'),
    `allowBuilds:
  '@google/genai': false
  better-sqlite3: false
  protobufjs: false
`,
  );
  execFileSync(pnpm, ['install'], isolated);
  const deps = readdirSync(join(scratch, 'node_modules/.pnpm'));
  assert(
    !deps.some((name) =>
      /^(electron|react|vitest|better-sqlite3|@dela-agent\+platform)@/.test(name),
    ),
  );
  execFileSync(
    process.execPath,
    [
      '-e',
      "require('node:assert/strict').equal(typeof require('@dela-agent/harness').startHarness, 'function')",
    ],
    isolated,
  );
  execFileSync(
    process.execPath,
    ['node_modules/@dela-agent/harness/dist/demo.cjs', '--demo'],
    isolated,
  );
  if (process.env.DELA_HARNESS_TEST_SSH) {
    execFileSync(
      pnpm,
      [
        '--filter',
        '@dela-agent/harness',
        'exec',
        'vitest',
        'run',
        'src/test/daemon.remote.test.ts',
      ],
      {
        stdio: 'inherit',
        env: { ...process.env, DELA_HARNESS_INSTALL: scratch },
      },
    );
  }
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
}
