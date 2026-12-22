import { app } from 'electron';
import terms from '../../../../../../docs/terms.md?raw';
import privacy from '../../../../../../docs/privacy.md?raw';
import { hostPorts } from '@dela-agent/platform/ports';

function revisionOf(markdown: string): string {
  const revision = /^最后更新：(\d{4}-\d{2}-\d{2})\s*$/m.exec(markdown)?.[1];
  if (!revision) throw new Error('条款缺少修订日期');
  return revision;
}

const revisions = { terms: revisionOf(terms), privacy: revisionOf(privacy) };

const firstUsageStatisticsRevision = '2026-12-15';
export const usageStatisticsDisclosed =
  revisions.terms >= firstUsageStatisticsRevision &&
  revisions.privacy >= firstUsageStatisticsRevision;

export function recordConsent(): void {
  const db = hostPorts().database();
  const insert = db.prepare(
    'INSERT INTO consent_records (document, revision, app_version, accepted_at) VALUES (?, ?, ?, ?)',
  );
  const version = app.getVersion();
  const acceptedAt = new Date().toISOString();
  db.transaction(() => {
    for (const [document, revision] of Object.entries(revisions))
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
    .get(revisions.terms, revisions.privacy) as { count: number };
  return row.count === 2;
}
