import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const state = vi.hoisted(() => ({ root: '' }));

vi.mock('electron', () => ({
  app: { getPath: () => state.root, getVersion: () => '1.1.0', isPackaged: false },
}));

import { closeDatabase, getDatabase, openDatabase } from '../../../../app/main/database';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import { settingsSchema } from '../../data/schema';
import { hasConsented, recordConsent } from '../consent';

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'dela-consent-'));
  provideTestHostPorts({ paths: { userData: () => state.root }, database: getDatabase });
  openDatabase([{ id: 'settings', schema: settingsSchema }]);
});

function rows() {
  return getDatabase()
    .prepare(
      'SELECT document, revision, app_version AS appVersion, accepted_at AS at FROM consent_records ORDER BY id',
    )
    .all() as { document: string; revision: string; appVersion: string; at: string }[];
}

afterEach(() => {
  closeDatabase();
  rmSync(state.root, { recursive: true, force: true });
});

it('旧版本记录保留，任一份条款版本不匹配都需要重新确认', () => {
  expect(hasConsented()).toBe(false);
  recordConsent();
  expect(hasConsented()).toBe(true);
  const accepted = rows();
  expect(accepted.map((row) => row.document)).toEqual(['terms', 'privacy']);
  expect(accepted[0]!.revision).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(accepted[0]!.appVersion).toBe('1.1.0');
  expect(Date.parse(accepted[0]!.at)).not.toBeNaN();

  const db = getDatabase();
  for (const doc of accepted) {
    db.prepare("UPDATE consent_records SET revision='old' WHERE document=?").run(doc.document);
    expect(hasConsented()).toBe(false);
    recordConsent();
    expect(hasConsented()).toBe(true);
  }
  expect(rows()).toHaveLength(6);
});

it('写入第二份失败时回滚整次确认', () => {
  getDatabase().exec(`CREATE TRIGGER fail_privacy BEFORE INSERT ON consent_records
    WHEN NEW.document='privacy' BEGIN SELECT RAISE(ABORT, 'write failed'); END;`);
  expect(recordConsent).toThrow('write failed');
  expect(rows()).toEqual([]);
  expect(hasConsented()).toBe(false);
});
