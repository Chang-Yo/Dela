import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addSuppressionRule,
  beginSubscription,
  commitAcquisition,
  createTopicAlert,
  evaluateTopicAlerts,
  openTrackerDatabase,
  publishDigest,
  updateTopicAlert,
} from '@uni-watch/core';
import { afterEach, describe, expect, it } from 'vitest';
import { websiteTrackerCommands } from '../skill/scripts/commands';
import { listTrackedTopics, queryTopicMatches, queryTrackedNotices } from '../skill/scripts/store';

const tempDirs: string[] = [];
const originalDelaUserData = process.env.DELA_USER_DATA;

function setupTempUniwatchDb() {
  const dir = mkdtempSync(join(tmpdir(), 'dela-website-skill-'));
  tempDirs.push(dir);
  process.env.DELA_USER_DATA = dir;
  const dbPath = join(dir, 'uniwatch.sqlite');
  const db = openTrackerDatabase(dbPath);
  const job = beginSubscription(db, {
    entryUrl: 'https://jwc.sjtu.edu.cn/index/mxxsdtz.htm',
    preference: '奖学金与选课通知',
    siteTimezone: 'Asia/Shanghai',
    scanAnchorUtc: '2026-12-03T08:00:00Z',
  });
  const prefId = (
    db
      .prepare('SELECT active_preference_version_id AS prefId FROM subscriptions WHERE id = ?')
      .get(job.subscriptionId) as { prefId: string }
  ).prefId;

  const recentUrl = 'https://jwc.sjtu.edu.cn/info/1001/9001.htm';
  const archiveUrl = 'https://jwc.sjtu.edu.cn/info/1001/8990.htm';
  const now = '2026-12-03T08:00:00Z';

  db.prepare(
    `INSERT INTO messages (
      id, subscription_id, canonical_url, content_fingerprint, title, published_at,
      published_precision, published_evidence, last_major_update_at, effective_at, key_dates_json,
      content_scope, access_level, cleaned_body, attachments_json, source_channels_json,
      evaluated_pref_version_id, admission_status, first_seen_scan_id, last_seen_scan_id, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'date', ?, ?, ?, ?, ?, 'public', ?, ?, ?, ?, 'included', ?, ?, ?)`,
  ).run(
    'msg-recent',
    job.subscriptionId,
    recentUrl,
    'fp-1',
    '本科生国家奖学金评审通知',
    '2026-12-03',
    'list:date_block',
    now,
    '2026-12-03',
    JSON.stringify({ deadline: '2026-12-10' }),
    'full_body',
    '请于 2026-12-10 前在教学信息服务网提交奖学金申请材料。',
    JSON.stringify(['https://jwc.sjtu.edu.cn/files/apply.pdf']),
    JSON.stringify(['https://jwc.sjtu.edu.cn/index/mxxsdtz.htm']),
    prefId,
    job.scanRunId,
    job.scanRunId,
    '2026-12-16',
  );

  db.prepare(
    `INSERT INTO message_revisions (
      id, message_id, scan_run_id, detected_at, change_kind, diff_summary, before_snapshot_json, after_snapshot_json
    ) VALUES (?, ?, ?, ?, 'major_fact_change', ?, '{}', '{}')`,
  ).run(
    'rev-1',
    'msg-recent',
    job.scanRunId,
    now,
    JSON.stringify([{ kind: 'deadline', before: '2026-12-08', after: '2026-12-10' }]),
  );

  db.prepare(
    `INSERT INTO messages (
      id, subscription_id, canonical_url, content_fingerprint, title, published_at,
      published_precision, published_evidence, last_major_update_at, effective_at, key_dates_json,
      content_scope, access_level, cleaned_body, attachments_json, source_channels_json,
      evaluated_pref_version_id, admission_status, first_seen_scan_id, last_seen_scan_id, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'date', ?, NULL, ?, '{}', 'full_body', 'public', ?, '[]', ?, ?, 'included', ?, ?, ?)`,
  ).run(
    'msg-archive',
    job.subscriptionId,
    archiveUrl,
    'fp-2',
    '冬季学期选课补退选通知',
    '2026-11-24',
    'list:date_block',
    '2026-11-24',
    '请按期完成补退选确认。',
    JSON.stringify(['https://jwc.sjtu.edu.cn/index/mxxsdtz.htm']),
    prefId,
    job.scanRunId,
    job.scanRunId,
    '2026-12-07',
  );

  commitAcquisition(db, {
    scanRunId: job.scanRunId,
    status: 'acquired',
    finishedAt: now,
    coverage: {},
    materials: [
      {
        key: 'm1',
        originalUrl: recentUrl,
        payload: {
          title: '本科生国家奖学金评审通知',
          publishedAt: '2026-12-03',
          publishedEvidence: 'list:date_block',
          bodyText: '请于 2026-12-10 前在教学信息服务网提交奖学金申请材料。',
          attachmentUrls: ['https://jwc.sjtu.edu.cn/files/apply.pdf'],
          sourceChannels: ['https://jwc.sjtu.edu.cn/index/mxxsdtz.htm'],
          contentScope: 'full_body',
        },
      },
      {
        key: 'm2',
        originalUrl: archiveUrl,
        payload: {
          title: '冬季学期选课补退选通知',
          publishedAt: '2026-11-24',
          publishedEvidence: 'list:date_block',
          bodyText: '请按期完成补退选确认。',
          attachmentUrls: [],
          sourceChannels: ['https://jwc.sjtu.edu.cn/index/mxxsdtz.htm'],
          contentScope: 'full_body',
        },
      },
    ],
  });

  publishDigest(db, {
    id: 'digest-1',
    subscriptionId: job.subscriptionId,
    scanRunId: job.scanRunId,
    preferenceVersionId: prefId,
    modelId: 'deterministic',
    brief: {
      text: '近 7 天共 1 条已确认消息。',
      confirmedCount: 1,
      uncertainCount: 0,
      newCount: 1,
      updatedCount: 1,
    },
    fullMarkdown: '# jwc.sjtu.edu.cn · 近期摘要\n',
    citedMessageIds: ['M1', 'M2'],
    createdAt: now,
    renderData: {
      entryUrl: 'https://jwc.sjtu.edu.cn/index/mxxsdtz.htm',
      coverage: {},
      materials: [
        {
          id: 'M1',
          title: '本科生国家奖学金评审通知',
          publishedAt: '2026-12-03',
          effectiveAt: '2026-12-03',
          originalUrl: recentUrl,
          attachmentUrls: ['https://jwc.sjtu.edu.cn/files/apply.pdf'],
          contentScope: 'full_body',
          isNew: true,
          changes: [{ kind: 'deadline', before: '2026-12-08', after: '2026-12-10' }],
          archiveOnly: false,
          decision: {
            decision: 'included',
            summary: '申请截止日延至 2026-12-10。',
            focus: true,
          },
        },
        {
          id: 'M2',
          title: '冬季学期选课补退选通知',
          publishedAt: '2026-11-24',
          effectiveAt: '2026-11-24',
          originalUrl: archiveUrl,
          attachmentUrls: [],
          contentScope: 'full_body',
          isNew: false,
          changes: [],
          archiveOnly: true,
          decision: {
            decision: 'included',
            summary: '请按期完成补退选确认。',
            focus: false,
          },
        },
      ],
      groups: [],
    },
  });

  db.close();
  return { subscriptionId: job.subscriptionId, recentUrl, archiveUrl };
}

afterEach(() => {
  if (originalDelaUserData === undefined) {
    delete process.env.DELA_USER_DATA;
  } else {
    process.env.DELA_USER_DATA = originalDelaUserData;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 });
  }
});

describe('website-tracker skill commands', () => {
  it('handles missing uniwatch.sqlite gracefully in list_sites and query_notices', () => {
    const missingDir = mkdtempSync(join(tmpdir(), 'dela-website-empty-'));
    tempDirs.push(missingDir);
    process.env.DELA_USER_DATA = missingDir;

    const sitesRes = websiteTrackerCommands.list_sites.execute({}) as {
      sites: unknown[];
      coverage: { complete: boolean };
    };
    expect(sitesRes.sites).toEqual([]);
    expect(sitesRes.coverage.complete).toBe(false);

    const noticesRes = websiteTrackerCommands.query_notices.execute({}) as {
      items: unknown[];
      total: number;
      coverage: { complete: boolean };
    };
    expect(noticesRes.items).toEqual([]);
    expect(noticesRes.total).toBe(0);
    expect(noticesRes.coverage.complete).toBe(false);
  });

  it('lists subscribed sites, queries cached notices with archive decay, and reads full body with revisions', () => {
    const seeded = setupTempUniwatchDb();

    const sites = websiteTrackerCommands.list_sites.execute({}) as {
      sites: Array<{
        subscriptionId: string;
        host: string;
        confirmedCount: number;
        updatedCount: number;
      }>;
      coverage: { complete: boolean };
    };
    expect(sites.coverage.complete).toBe(true);
    expect(sites.sites).toEqual([
      expect.objectContaining({
        subscriptionId: seeded.subscriptionId,
        host: 'jwc.sjtu.edu.cn',
        confirmedCount: 1,
        updatedCount: 1,
      }),
    ]);

    const activeOnly = queryTrackedNotices({
      asOfUtc: '2026-12-03T08:00:00Z',
      includeArchive: false,
    });
    expect(activeOnly.items).toHaveLength(1);
    expect(activeOnly.items[0]).toMatchObject({
      originalUrl: seeded.recentUrl,
      focus: true,
      archiveOnly: false,
      attachmentCount: 1,
    });

    const withArchive = queryTrackedNotices({
      asOfUtc: '2026-12-03T08:00:00Z',
      includeArchive: true,
      query: '选课',
    });
    expect(withArchive.items).toHaveLength(1);
    expect(withArchive.items[0]).toMatchObject({
      originalUrl: seeded.archiveUrl,
      archiveOnly: true,
    });

    // After 14 days from 2026-11-24 (e.g. 2026-12-10), archive notice expires while recent notice moves to archive.
    const decayed = queryTrackedNotices({
      asOfUtc: '2026-12-10T08:00:00Z',
      includeArchive: true,
    });
    expect(decayed.items.map((item) => item.originalUrl)).toEqual([seeded.recentUrl]);
    expect(decayed.items[0]?.archiveOnly).toBe(true);
    expect(decayed.items[0]?.isNew).toBe(false);

    const decayedNewOnly = queryTrackedNotices({
      asOfUtc: '2026-12-10T08:00:00Z',
      includeArchive: true,
      onlyNew: true,
    });
    expect(decayedNewOnly.items).toEqual([]);

    const detail = websiteTrackerCommands.read_notice.execute({
      originalUrl: seeded.recentUrl,
    }) as {
      title: string;
      bodyText: string;
      attachmentUrls: string[];
      keyDates: { deadline?: string };
      revisions: Array<{ changes: Array<{ kind: string; before: string; after: string }> }>;
    };
    expect(detail.title).toBe('本科生国家奖学金评审通知');
    expect(detail.bodyText).toContain('2026-12-10');
    expect(detail.attachmentUrls).toEqual(['https://jwc.sjtu.edu.cn/files/apply.pdf']);
    expect(detail.keyDates.deadline).toBe('2026-12-10');
    expect(detail.revisions[0]?.changes).toEqual([
      { kind: 'deadline', before: '2026-12-08', after: '2026-12-10' },
    ]);

    expect(() =>
      websiteTrackerCommands.read_notice.execute({
        originalUrl: 'https://jwc.sjtu.edu.cn/info/1001/missing.htm',
      }),
    ).toThrow('未在本地缓存中找到该官网公告');
  });

  it('lists v0.6.0 topic alerts and enforces expiry, scope, suppression, and rule version', () => {
    const seeded = setupTempUniwatchDb();
    const db = openTrackerDatabase(join(process.env.DELA_USER_DATA!, 'uniwatch.sqlite'));
    let topicId = '';
    const liveNow = new Date();
    const liveYmd = liveNow.toISOString().slice(0, 10);
    const liveExpiryDate = new Date(liveNow.getTime() + 13 * 86_400_000);
    const liveExpiryYmd = liveExpiryDate.toISOString().slice(0, 10);
    const liveUrl = 'https://jwc.sjtu.edu.cn/info/1001/9002.htm';

    try {
      const prefId = (
        db
          .prepare('SELECT active_preference_version_id AS prefId FROM subscriptions WHERE id = ?')
          .get(seeded.subscriptionId) as { prefId: string }
      ).prefId;
      const scanId = (
        db
          .prepare('SELECT id FROM scan_runs WHERE subscription_id = ? LIMIT 1')
          .get(seeded.subscriptionId) as { id: string }
      ).id;
      db.prepare(
        `INSERT INTO messages (
          id, subscription_id, canonical_url, content_fingerprint, title, published_at,
          published_precision, published_evidence, last_major_update_at, effective_at, key_dates_json,
          content_scope, access_level, cleaned_body, attachments_json, source_channels_json,
          evaluated_pref_version_id, admission_status, first_seen_scan_id, last_seen_scan_id, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'date', ?, NULL, ?, '{}', 'full_body', 'public', ?, '[]', ?, ?, 'included', ?, ?, ?)`,
      ).run(
        'msg-live',
        seeded.subscriptionId,
        liveUrl,
        'fp-live',
        '奖学金动态测试通知',
        liveYmd,
        'list:date_block',
        liveYmd,
        '当前有效期的奖学金测试公告。',
        JSON.stringify(['https://jwc.sjtu.edu.cn/index/mxxsdtz.htm']),
        prefId,
        scanId,
        scanId,
        liveExpiryYmd,
      );

      const topic = createTopicAlert(db, {
        name: '奖学金',
        queryText: '奖学金',
        signalLevel: 'all',
        deliveryMode: 'immediate',
      });
      topicId = topic.id;
      evaluateTopicAlerts(db, {
        topicAlertId: topic.id,
        nowIso: '2026-12-03T08:00:00Z',
        includeAuthenticated: false,
      });
      evaluateTopicAlerts(db, {
        topicAlertId: topic.id,
        nowIso: liveNow.toISOString(),
        includeAuthenticated: false,
      });
    } finally {
      db.close();
    }

    const liveTopics = websiteTrackerCommands.list_topics.execute({}) as {
      topics: Array<{ id: string; name: string; matchCount: number }>;
      coverage: { complete: boolean };
    };
    expect(liveTopics.coverage.complete).toBe(true);
    expect(liveTopics.topics).toEqual([
      expect.objectContaining({ id: topicId, name: '奖学金', matchCount: 1 }),
    ]);

    const liveMatches = websiteTrackerCommands.query_topic_matches.execute({
      topicAlertId: topicId,
    }) as {
      items: Array<{ originalUrl: string; topicName: string }>;
      total: number;
    };
    expect(liveMatches.total).toBe(1);
    expect(liveMatches.items[0]).toMatchObject({
      originalUrl: liveUrl,
      topicName: '奖学金',
    });

    const activeAtSeed = listTrackedTopics(undefined, '2026-12-03T08:00:00Z');
    expect(activeAtSeed.topics).toEqual([expect.objectContaining({ id: topicId, matchCount: 1 })]);
    const matchedAtSeed = queryTopicMatches({
      topicAlertId: topicId,
      asOfUtc: '2026-12-03T08:00:00Z',
    });
    expect(matchedAtSeed.items.map((item) => item.originalUrl)).toEqual([seeded.recentUrl]);

    const afterExpiry = queryTopicMatches({
      topicAlertId: topicId,
      asOfUtc: '2026-12-20T08:00:00Z',
    });
    expect(afterExpiry.items).toEqual([]);

    const db2 = openTrackerDatabase(join(process.env.DELA_USER_DATA!, 'uniwatch.sqlite'));
    try {
      const scoped = updateTopicAlert(db2, topicId, { subscriptionIds: ['other-sub'] });
      expect(scoped.ruleVersion).toBeGreaterThanOrEqual(1);
      expect(
        queryTopicMatches({ topicAlertId: topicId, asOfUtc: '2026-12-03T08:00:00Z' }).items,
      ).toEqual([]);

      updateTopicAlert(db2, topicId, { subscriptionIds: null, queryText: '资助' });
      expect(
        queryTopicMatches({ topicAlertId: topicId, asOfUtc: '2026-12-03T08:00:00Z' }).items,
      ).toEqual([]);

      const dbRule = addSuppressionRule(db2, {
        subscriptionId: seeded.subscriptionId,
        kind: 'title_keyword',
        pattern: '奖学金动态',
        sourceAccessLevel: null,
      });
      expect(dbRule.id).toBeTruthy();
      updateTopicAlert(db2, topicId, { queryText: '奖学金' });
      evaluateTopicAlerts(db2, {
        topicAlertId: topicId,
        nowIso: liveNow.toISOString(),
        includeAuthenticated: false,
      });
      expect(
        queryTopicMatches({ topicAlertId: topicId, asOfUtc: liveNow.toISOString() }).items,
      ).toEqual([]);
    } finally {
      db2.close();
    }
  });
});
