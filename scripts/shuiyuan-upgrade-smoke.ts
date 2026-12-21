// 旧加密快照用临时密钥验证 Electron 系统密钥存储和水源的首次启动迁移。
import { app, safeStorage } from 'electron';
import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeDatabase, openDatabase } from '@dela/harness/database';
import { electronPorts } from '../src/app/main/host-electron';
import { provideHostPorts } from '@dela/platform/ports';
import { remotesModule } from '../src/modules/remotes';
import { getWorkspaceState, workspaceModule } from '../src/modules/workspace';
import { shuiyuanModule } from '../src/sjtu/shuiyuan';

const profile = mkdtempSync(join(tmpdir(), 'dela-shuiyuan-upgrade-'));
for (const name of ['userData', 'home', 'documents'] as const) app.setPath(name, profile);

app
  .whenReady()
  .then(async () => {
    provideHostPorts(electronPorts);
    openDatabase([remotesModule, workspaceModule, shuiyuanModule]);
    const snapshot = join(profile, 'shuiyuan-snapshots');
    const partialDir = join(snapshot, '42.partial');
    mkdirSync(partialDir, { recursive: true });
    const key = randomBytes(32);
    writeFileSync(join(snapshot, 'key.bin'), safeStorage.encryptString(key.toString('base64')));
    const header = Buffer.from('DELA-SNAPSHOT-1'),
      nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(header);
    const post = {
      id: 1,
      postNumber: 1,
      username: 'fixture',
      createdAt: '2026-11-01',
      replyToPostNumber: null,
      cooked: '<p>测试楼层</p>',
    };
    const bytes = Buffer.concat([cipher.update(JSON.stringify(post)), cipher.final()]);
    writeFileSync(
      join(partialDir, 'posts.ndjson'),
      Buffer.concat([header, nonce, cipher.getAuthTag(), bytes]).toString('base64') + '\n',
    );
    assert.deepEqual(await shuiyuanModule.migrateFiles!(), []);
    const recovered = getWorkspaceState().entries.find((item) => item.name === '水源话题 42.md');
    assert(recovered?.path);
    assert.match(readFileSync(recovered.path, 'utf8'), /测试楼层/);
    assert(existsSync(join(partialDir, 'posts.ndjson')));
    console.log('Shuiyuan upgrade smoke passed: encrypted draft recovered as Markdown.');
  })
  .finally(closeDatabase)
  .then(() => app.exit(0))
  .catch((error: unknown) => {
    console.error(error);
    app.exit(1);
  });
