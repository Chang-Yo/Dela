import { app } from 'electron';
import { hostPorts } from '../../../core/ports';
import { legalRevisions } from '../contract';

const firstUsageStatisticsRevision = '2026-12-15';
export const usageStatisticsDisclosed =
  legalRevisions.terms >= firstUsageStatisticsRevision &&
  legalRevisions.privacy >= firstUsageStatisticsRevision;

export function recordConsent(): void {
  const db = hostPorts().database();
  const insert = db.prepare(
    'INSERT INTO consent_records (document, revision, app_version, accepted_at) VALUES (?, ?, ?, ?)',
  );
  const version = app.getVersion();
  const acceptedAt = new Date().toISOString();
  db.transaction(() => {
    for (const [document, revision] of Object.entries(legalRevisions))
      insert.run(document, revision, version, acceptedAt);
  })();
}

export function hasConsented(): boolean {
  const row = hostPorts()
    .database()
    .prepare(
      `SELECT COUNT(DISTINCT document) AS count FROM consent_records
     WHERE (document = 'terms' AND revision = ?) OR (document = 'privacy' AND revision = ?)`,
    )
    .get(legalRevisions.terms, legalRevisions.privacy) as { count: number };
  return row.count === 2;
}
