import { app, safeStorage } from 'electron';
import { constants, copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { exportShuiyuanSnapshots, inspectFolders, RecoveryError } from './recover';
import { regularFile } from './snapshot-files';

export function isolatedProfile(name: 'fixture' | 'recovery') {
  const root = process.env.DELA_RECOVERY_TEMP;
  if (!root) throw new RecoveryError('请通过 pnpm recover:shuiyuan 运行此工具。');
  const profile = name === 'fixture' ? join(root, name, '应用数据') : join(root, name);
  mkdirSync(profile, { mode: 0o700 });
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  return profile;
}

export async function recoverOnOriginalMachine(backup: string, output: string) {
  const profile = isolatedProfile('recovery');
  const source = inspectFolders(backup, output);
  // Windows 的系统凭据依赖原配置。只在临时副本中启动 Electron。
  if (process.platform === 'win32') {
    try {
      const file = regularFile(join(source.data, 'Local State'));
      copyFileSync(file, join(profile, 'Local State'), constants.COPYFILE_EXCL);
    } catch {
      throw new RecoveryError(
        'Windows 恢复需要原机备份中的「应用数据/Local State」。请保留完整备份。',
      );
    }
  }
  await app.whenReady();
  if (!safeStorage.isEncryptionAvailable())
    throw new RecoveryError('系统密钥存储暂不可用。请在原系统账户中解锁密钥存储后重试。');
  return exportShuiyuanSnapshots(source, (value) => safeStorage.decryptString(value));
}
