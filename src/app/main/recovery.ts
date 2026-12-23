import { app, dialog } from 'electron';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { hostPorts } from '../../core/ports';
import { exportUserData } from '../../modules/settings';
import type { BackupResult } from '../../modules/settings/contract';
import { DatabaseVersionError } from './database';
import { UnsupportedDataVersionError } from './migrations';
import { storageDirectoryOf } from './storage';

/** 数据库记着本代码不认识的格式版本：旧到无法升级，或由更新版本的 Dela 创建。 */
export function isDatabaseVersionError(error: unknown): boolean {
  return error instanceof DatabaseVersionError || error instanceof UnsupportedDataVersionError;
}

// -wal/-shm 属于故障库的连接状态，一并删除，免得重建的新库读到旧日志。
const databaseFiles = ['dela.db', 'dela.db-wal', 'dela.db-shm', 'dela.db-journal'];

/** 删除数据库文件组，其余本机数据保持原样。 */
export function clearLocalDatabase(): void {
  const directory = hostPorts().paths.userData();
  for (const name of databaseFiles) rmSync(join(directory, name), { force: true });
}

/** 借故障库现开一个连接：版本检查已被拒绝，这里只为读存储位置与做快照，不建表也不迁移。 */
async function exportDatabaseSource(): Promise<BackupResult> {
  const database = new Database(join(hostPorts().paths.userData(), 'dela.db'));
  try {
    return await exportUserData(null, { database, storage: storageDirectoryOf(database) });
  } finally {
    database.close();
  }
}

/** 版本报错的启动恢复：把本机数据导出到用户选定的位置后清除数据库，重启为初始状态。 */
export async function recoverDatabase(reason: string): Promise<void> {
  const choice = await dialog.showMessageBox({
    type: 'error',
    message: 'Dela 无法启动',
    detail: reason,
    buttons: ['导出并清除本机数据', '退出'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (choice.response !== 0) {
    app.exit(1);
    return;
  }

  // 导出失败、位置不可用或用户取消都不清除任何数据，退出后可再试。
  let backupPath = '';
  for (;;) {
    let result: BackupResult;
    try {
      result = await exportDatabaseSource();
    } catch (error) {
      dialog.showErrorBox(
        '导出本机数据失败',
        error instanceof Error ? error.message : String(error),
      );
      app.exit(1);
      return;
    }
    if (result.status === 'exported') {
      backupPath = result.path;
      break;
    }
    if (result.status === 'cancelled') {
      app.exit(1);
      return;
    }
    await dialog.showMessageBox({
      type: 'warning',
      message: '导出位置不可用',
      detail: result.reason,
      buttons: ['重新选择'],
    });
  }

  try {
    clearLocalDatabase();
  } catch (error) {
    dialog.showErrorBox('清除本机数据失败', error instanceof Error ? error.message : String(error));
    app.exit(1);
    return;
  }

  await dialog.showMessageBox({
    type: 'info',
    message: '本机数据已导出并清除',
    detail: `备份位置：${backupPath}\nDela 将重新启动并创建新的数据。`,
    buttons: ['重新启动'],
    noLink: true,
  });
  app.relaunch();
  app.exit(0);
}
