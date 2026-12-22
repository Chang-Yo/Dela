// 用两个隔离进程验证旧版 Electron 备份恢复，避免在当前进程内复用密钥。
import { app, safeStorage } from 'electron';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  isolatedProfile,
  recoverOnOriginalMachine,
} from '../../../tools/upgrader/shuiyuan/electron';
import { fixture } from '../../../tools/upgrader/shuiyuan/fixture';

async function verify() {
  const root = process.env.DELA_RECOVERY_TEMP;
  assert(root);
  if (process.argv.includes('--seed')) {
    const profile = isolatedProfile('fixture');
    await app.whenReady();
    fixture(profile, (value) => safeStorage.encryptString(value));
    app.quit();
    return;
  }
  const backup = join(root, 'fixture'),
    output = join(root, 'output');
  mkdirSync(backup);
  mkdirSync(output);
  const seed = spawnSync(process.execPath, [process.argv[1]!, '--seed'], {
    stdio: 'inherit',
    timeout: 25000,
  });
  assert.equal(seed.status, 0);
  const { files, failed } = await recoverOnOriginalMachine(backup, output);
  assert.deepEqual(failed, []);
  assert.equal(files.length, 2);
  assert.match(readFileSync(join(output, '水源话题 42.md'), 'utf8'), /测试楼层/);
  assert.match(readFileSync(join(output, '水源话题 42（未完成）.md'), 'utf8'), /草稿楼层/);
  const snapshots = join(backup, '应用数据', 'shuiyuan-snapshots');
  assert(existsSync(join(snapshots, '42.partial', 'posts.ndjson')));
  assert(existsSync(join(snapshots, '42', 'index.json')));
  console.log('Shuiyuan upgrade smoke passed. Recovered encrypted pages and draft offline.');
  app.exit(0);
}
verify().catch((error: unknown) => {
  console.error(error);
  app.exit(1);
});
