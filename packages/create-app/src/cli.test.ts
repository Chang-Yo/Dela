import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { test } from 'vitest';
import { extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, mkdtempDisposableSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { manifest } from '@dela-agent/sdk/manifest';

const cli = fileURLToPath(new URL('./cli' + extname(import.meta.filename), import.meta.url));
function run(...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
}
test('creates the application, leaves existing data intact and supports safe display names', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'dela-scaffold-'));
  t.onTestFinished(() => dir.remove());
  const app = join(dir.path, 'my-notes');
  const name = '速记 "A" <section>';
  const result = run(app, '--name', name);
  assert.equal(result.status, 0, result.stderr);
  const read = (path: string) => readFileSync(join(app, path), 'utf8');
  const data = manifest.parse(JSON.parse(read('dela.app.json')));
  assert.equal(data.name, name);
  assert.equal(data.id, 'local.my-notes');
  assert.deepEqual(data.permissions, []);
  assert.ok(read('src/api.ts').includes('serverApi'));
  const spec = JSON.parse(read('package.json'));
  assert.equal(spec.dependencies['@kynthos/ui'], '1.0.0');
  assert.equal(spec.devDependencies['@kynthos/cli'], '1.0.0');
  assert.ok(read('src/view/style.css').includes('@kynthos/ui/kynthos.css'));
  assert.deepEqual(data.contributes.skills, ['skills/local-my-notes']);
  assert.match(read('skills/local-my-notes/SKILL.md'), /name: local-my-notes/);
  assert.ok(!read('src/view/index.html').includes(name));
  assert.notEqual(run(app).status, 0);
  assert.equal(JSON.parse(read('dela.app.json')).name, name);
  const invalid = join(dir.path, 'bad');
  assert.notEqual(run(invalid, '--id', '../a').status, 0);
  assert.equal(existsSync(invalid), false);
});
