// 装入仓库外的临时项目，验证发布文件、类型入口和脚手架，整个过程不需要发布凭据。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extract } from 'tar';
import { stringify } from 'yaml';
import template from '../packages/create-app/template/package.template.json' with { type: 'json' };

const pnpm = process.env.npm_execpath;
assert(pnpm, '请使用 pnpm smoke:packages');
const scratch = mkdtempDisposableSync(join(tmpdir(), 'dela-npm-'));
const cwd = scratch.path;
const options = { cwd, stdio: 'inherit' } as const;
const targets = [
  'sdk',
  'app-host',
  'platform',
  'markdown',
  'editor',
  'workbench',
  'harness',
  'library',
  'create-app',
];
try {
  execFileSync(pnpm, [
    '--filter',
    '@dela-agent/*',
    '--fail-if-no-match',
    'pack',
    '--pack-destination',
    cwd,
  ]);
  const local: Record<string, string> = {};
  const imports: string[] = [];
  for (const file of readdirSync(cwd).filter((f) => f.endsWith('.tgz'))) {
    const folder = join(cwd, file + '.dir');
    mkdirSync(folder);
    await extract({
      strict: true,
      file: join(cwd, file),
      cwd: folder,
      strip: 1,
      onReadEntry: (entry) => {
        assert(!/\.(env|map|pem|key|sqlite|db|log)$/i.test(entry.path), entry.path);
        assert(['File', 'Directory'].includes(entry.type), entry.path);
      },
    });
    const content = readFileSync(join(folder, 'package.json'), 'utf8');
    assert(!content.includes('workspace:'), file);
    const { name, bin, exports: entries } = JSON.parse(content);
    assert(name.startsWith('@dela-agent/'));
    assert(existsSync(join(folder, 'LICENSE')) && existsSync(join(folder, 'README.md')), name);
    local[name] = 'file:./' + file;
    for (const [subpath, value] of Object.entries(entries ?? {})) {
      if (typeof value === 'string') assert(existsSync(join(folder, value)), value);
      else {
        const { types, default: entry } = value as { types: string; default: string };
        assert(existsSync(join(folder, entry)) && existsSync(join(folder, types)), subpath);
        imports.push(`export * as api${imports.length} from '${name}${subpath.slice(1)}';`);
      }
    }
    for (const entry of Object.values<string>(bin ?? {}))
      assert(readFileSync(join(folder, entry), 'utf8').startsWith('#!/usr/bin/env node'));
    if (name === '@dela-agent/platform')
      assert.deepEqual(readdirSync(join(folder, 'dist')), ['protocol']);
  }
  assert.deepEqual(Object.keys(local).sort(), targets.map((n) => '@dela-agent/' + n).sort());
  const config = { overrides: local, allowBuilds: { protobufjs: false, '@google/genai': false } };
  writeFileSync(join(cwd, 'pnpm-workspace.yaml'), stringify(config));
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: {
        ...local,
        ...template.devDependencies,
        react: template.dependencies.react,
        'react-dom': template.dependencies['react-dom'],
      },
    }),
  );
  execFileSync(pnpm, ['install'], options);
  writeFileSync(join(cwd, 'consumer.ts'), imports.join('\n'));
  execFileSync(
    pnpm,
    [
      'exec',
      'tsc',
      '--noEmit',
      '--strict',
      '--target',
      'es2023',
      '--module',
      'esnext',
      '--moduleResolution',
      'bundler',
      '--types',
      'node,vite/client',
      'consumer.ts',
    ],
    options,
  );
  execFileSync(pnpm, ['exec', 'create-dela-app', 'my-notes'], options);
  const sample = { ...options, cwd: join(cwd, 'my-notes') };
  const overrides = { '@dela-agent/sdk': local['@dela-agent/sdk']!.replace('./', '../') };
  writeFileSync(join(sample.cwd, 'pnpm-workspace.yaml'), stringify({ overrides }));
  execFileSync(pnpm, ['install'], sample);
  execFileSync(pnpm, ['run', 'ui:doctor'], sample);
  const key = join(cwd, 'test.pem');
  writeFileSync(
    key,
    generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
    { mode: 0o600, flag: 'wx' },
  );
  execFileSync(pnpm, ['run', 'pack', '--key', key], sample);
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import {inspectPackage} from '@dela-agent/app-host';
    import assert from 'node:assert/strict';
    const pkg=await inspectPackage('./my-notes/artifacts/local.my-notes-0.1.0.delaapp');
    assert.equal(pkg.manifest.id,'local.my-notes');
    assert(pkg.files.get('dist/kynthos-license.txt')?.toString().includes('Apache License'));
    assert(pkg.files.has('skills/local-my-notes/SKILL.md'));`,
    ],
    options,
  );
  console.log(
    'PASS',
    targets.length,
    'public packages, typed imports, generated app, signature and assets',
  );
} finally {
  scratch.remove();
}
