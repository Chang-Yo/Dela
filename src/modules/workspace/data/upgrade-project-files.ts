import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { hostPorts } from '@dela/platform/ports';
import { availablePath } from '../main/disk-name';
import { localExportDirectory, prepareStorage, workspaceRootDirectory } from '../main/api';

type UpgradeInputs = {
  prefix: string;
  inventory?: () => Promise<{ id: string; name: string; draft: boolean }[]>;
  write: (id: string, parent: string, draft: boolean) => Promise<unknown>;
};

type Transfer = {
  id: string;
  name: string;
  source_id: string | null;
  local_path: string | null;
  parent_id: string | null;
  recovered: number;
  draft: number;
};

const inventoryKey = 'project-export-upgrade-inventoried';

async function inventorySnapshots(inventory: NonNullable<UpgradeInputs['inventory']>) {
  const db = hostPorts().database();
  if (db.prepare('SELECT 1 FROM workspace_settings WHERE key=?').get(inventoryKey)) return;
  const oldFiles = await inventory();
  db.transaction(() => {
    for (const item of oldFiles) {
      if (
        !item.draft &&
        db
          .prepare('SELECT 1 FROM workspace_legacy_references WHERE source_id=? AND draft=0')
          .get(item.id)
      )
        continue;
      db.prepare(
        'INSERT INTO workspace_legacy_references(id,name,source_id,draft,updated_at,recovered) VALUES(?,?,?,?,?,1)',
      ).run(randomUUID(), item.name, item.id, Number(item.draft), new Date().toISOString());
    }
    db.prepare('INSERT INTO workspace_settings(key,value) VALUES(?,?)').run(inventoryKey, '1');
  })();
}

async function transfer(row: Transfer, { write }: UpgradeInputs) {
  const db = hostPorts().database();
  if (!row.source_id) throw new Error('缺少来源编号，旧资料记录已保留');
  let parent = row.local_path ?? (row.recovered ? null : localExportDirectory(row.parent_id));
  if (!parent || !existsSync(parent)) {
    parent = join(workspaceRootDirectory(), '恢复的项目资料');
    await mkdir(parent, { recursive: true });
  }
  const stage = await mkdtemp(join(parent, '.dela-upgrade-'));
  try {
    await write(row.source_id, stage, Boolean(row.draft));
    const target = availablePath(parent, row.name.slice(0, 100) + '（升级副本）', true);
    await rename(stage, target);
  } catch (error) {
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
  db.prepare('DELETE FROM workspace_legacy_references WHERE id=?').run(row.id);
}

export async function upgradeProjectFiles(inputs: UpgradeInputs) {
  prepareStorage();
  try {
    if (inputs.inventory) await inventorySnapshots(inputs.inventory);
  } catch (error) {
    return ['读取旧快照目录失败：' + (error instanceof Error ? error.message : String(error))];
  }
  const db = hostPorts().database();
  const rows = db
    .prepare('SELECT * FROM workspace_legacy_references WHERE substr(source_id,1,?)=? ORDER BY id')
    .all(inputs.prefix.length, inputs.prefix) as Transfer[];
  const failures: string[] = [];
  for (const row of rows) {
    try {
      await transfer(row, inputs);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      db.prepare('UPDATE workspace_legacy_references SET error=? WHERE id=?').run(detail, row.id);
      failures.push(row.name + '：' + detail);
    }
  }
  return failures;
}
