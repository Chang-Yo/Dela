// 用项目锁定的生产依赖制作 Linux 安装包。构建机器不运行目标架构的原生模块。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create } from 'tar';
import { parse, parseAllDocuments, stringify } from 'yaml';

const root = join(import.meta.dirname, '../..');
const pnpm = process.env.npm_execpath;
assert(pnpm, '请使用 pnpm build:remote-harness');
const scratch = mkdtempSync(join(tmpdir(), 'dela-linux-'));
try {
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, 'package.json'), 'utf8'));
  const workspace = parse(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'));
  const lock = parseAllDocuments(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')).map((doc) =>
    doc.toJS(),
  );
  const deps = lock.find((doc) => doc.importers?.['packages/harness']);
  assert(deps);
  deps.importers = { '.': { dependencies: deps.importers['packages/harness'].dependencies } };
  writeFileSync(
    join(scratch, 'package.json'),
    JSON.stringify({ private: true, dependencies: manifest.dependencies }),
  );
  writeFileSync(
    join(scratch, 'pnpm-lock.yaml'),
    lock.map((doc) => '---\n' + stringify(doc)).join(''),
  );
  writeFileSync(
    join(scratch, 'pnpm-workspace.yaml'),
    stringify({
      ...workspace,
      packages: ['.'],
      nodeLinker: 'hoisted',
      supportedArchitectures: { os: ['linux'], cpu: ['x64', 'arm64'], libc: ['glibc'] },
    }),
  );
  execFileSync(pnpm, ['install', '--prod', '--frozen-lockfile'], {
    cwd: scratch,
    stdio: 'inherit',
  });
  const dist = join(import.meta.dirname, 'dist');
  mkdirSync(join(scratch, 'dist'));
  for (const file of readdirSync(dist)
    .filter((name) => name.endsWith('.cjs'))
    .sort())
    copyFileSync(join(dist, file), join(scratch, 'dist', file));
  copyFileSync(join(root, 'LICENSE'), join(scratch, 'LICENSE'));
  writeFileSync(
    join(scratch, 'dela-harness'),
    `#!/bin/sh
set -eu
base=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
export PATH="$base/bin:$PATH"
exec "$base/bin/node" "$base/dist/cli.cjs" "$@"
`,
  );
  const dest = join(root, '.build', 'remote-harness');
  mkdirSync(dest, { recursive: true });
  await create(
    {
      cwd: scratch,
      file: join(dest, 'runtime.tgz'),
      gzip: true,
      portable: true,
      noMtime: true,
      filter: (path, stat) =>
        'isSymbolicLink' in stat &&
        !stat.isSymbolicLink() &&
        !/(^|\/)\.(?:bin|pnpm|modules.yaml)(\/|$)/.test(path) &&
        !path.endsWith('.map'),
    },
    ['LICENSE', 'dela-harness', 'dist', 'node_modules'],
  );
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
}
