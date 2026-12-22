// 外部项目不能靠工作区链接补齐漏打包的组件、类型或样式。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import workbench from '../packages/workbench/package.json' with { type: 'json' };
import editor from '../packages/editor/package.json' with { type: 'json' };

const isWorkbench = process.argv.includes('--workbench');
const target = isWorkbench ? workbench : editor;
const pnpm = process.env.npm_execpath;
assert(pnpm, '请使用 pnpm smoke:editor');
const scratch = mkdtempSync(join(tmpdir(), 'dela-editor-'));
const isolated = { cwd: scratch, stdio: 'inherit' } as const;
try {
  execFileSync(pnpm, ['--filter', target.name, 'pack', '--pack-destination', scratch], {
    stdio: 'inherit',
  });
  const tarball = readdirSync(scratch).find((name) => name.endsWith('.tgz'));
  assert(tarball);
  const { devDependencies: dev } = target;
  writeFileSync(
    join(scratch, 'package.json'),
    JSON.stringify({
      type: 'module',
      private: true,
      dependencies: {
        [target.name]: 'file:./' + tarball,
        ...target.peerDependencies,
        '@types/react': dev['@types/react'],
        '@types/node': dev['@types/node'],
        typescript: dev.typescript,
      },
    }),
  );
  writeFileSync(
    join(scratch, 'demo.ts'),
    isWorkbench
      ? `import assert from 'node:assert/strict';
import {accessSync} from 'node:fs';
import {createWorkbenchLayout,Workbench,walkGroups,Toaster} from '@dela-agent/workbench';
assert.equal(typeof Workbench,'function');
assert.equal(typeof Toaster,'function');
accessSync(new URL(import.meta.resolve('@dela-agent/workbench/style.css')));
const first=createWorkbenchLayout().useWorkbenchLayout;
const second=createWorkbenchLayout().useWorkbenchLayout;
await first.getState().init(null);
first.getState().openTab('document:notes.md');
first.getState().splitGroup('primary','vertical');
assert.equal(walkGroups(first.getState().root).length,2);
assert.equal(walkGroups(second.getState().root)[0].tabs.length,0);
`
      : `import assert from 'node:assert/strict';
import {accessSync} from 'node:fs';
import {createDocumentDrafts,TextDocument,Toaster,Lightbox} from '@dela-agent/editor';
assert.equal(typeof TextDocument,'function');
assert.equal(typeof Toaster,'function');
assert.equal(typeof Lightbox,'function');
accessSync(new URL(import.meta.resolve('@dela-agent/editor/style.css')));
const store=createDocumentDrafts({
  read:async()=>({format:'markdown',title:'notes.md',text:'sample',revision:'1'}),
  saveNote:async()=>'2',
});
await store.getState().load('notes.md');
assert.equal(store.getState().drafts['notes.md'].text,'sample');
`,
  );
  execFileSync(pnpm, ['install'], isolated);
  const dist = join(scratch, 'node_modules', target.name, 'dist');
  const asset = (file: string) => readFileSync(join(dist, file), 'utf8');
  assert.match(asset('style.css'), /--kynthos-surface\s*:/);
  assert.match(asset('kynthos-ui.LICENSE.txt'), /Apache License/);
  assert.match(asset('index.js'), /from ["']@kynthos\/ui\//);
  for (const file of readdirSync(dist)) {
    if (file.endsWith('.d.ts') || file.endsWith('.js'))
      assert.doesNotMatch(asset(file), /@dela-internal\//, file);
  }
  execFileSync(
    pnpm,
    [
      'exec',
      'tsc',
      '--noEmit',
      '--target',
      'es2023',
      '--moduleResolution',
      'bundler',
      '--module',
      'esnext',
      '--types',
      'node',
      '--strict',
      'demo.ts',
    ],
    isolated,
  );
  execFileSync(process.execPath, ['demo.ts'], isolated);
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
}
