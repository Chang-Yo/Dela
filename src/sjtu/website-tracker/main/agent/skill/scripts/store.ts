import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import {
  coverage,
  freshness,
  match,
  page,
  toolError,
} from '../../../../../../core/capabilities/domain-tools';
import { localUserData } from '../../../../../../core/data/local';

function resolveUniwatchDbPath(explicitPath?: string): string {
  return explicitPath ?? join(localUserData(), 'uniwatch.sqlite');
}

function withReadonlyUniwatchDb<T>(
  fn: (db: Database.Database) => T,
  explicitPath?: string,
): T | undefined {
  const path = resolveUniwatchDbPath(explicitPath);
  if (!existsSync(path)) return undefined;
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    db.pragma('busy_timeout = 5000');
    return fn(db);
  } finally {
    db.close();
  }
}

function hostOf(url: string): string {
  return URL.parse(url)?.hostname ?? url;
}

function localYmdInTimezone(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    // Fallback to UTC calendar date if timezone identifier is invalid.
  }
  return date.toISOString().slice(0, 10);
}

function shiftYmd(ymd: string, days: number): string {
  const calendar = new Date(`${ymd}T00:00:00Z`);
  calendar.setUTCDate(calendar.getUTCDate() + days);
  return calendar.toISOString().slice(0, 10);
}

function safeJsonParse<T>(raw: string | null | undefined): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

function hasTable(db: Database.Database, table: string): boolean {
  const row = db
    .prepare<[string], { name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
    )
    .get(table);
  return row !== undefined;
}

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const rows = db.prepare<[], { name: string }>(`PRAGMA table_info(${table})`).all();
  return rows.some((row) => row.name === column);
}

interface SubscriptionRow {
  id: string;
  entryUrl: string;
  siteTimezone: string;
  signalLevel?: string;
  deliveryMode?: string;
  activeDigestId: string | null;
  externalLlmConsentAt: string | null;
}

interface ScanRow {
  id: string;
  status: string;
  anchorUtc: string;
  finishedAt: string | null;
  coverageJson: string;
}

interface DigestRow {
  id: string;
  scanRunId: string;
  status: string;
  modelId: string;
  briefJson: string | null;
  renderDataJson: string | null;
  errorCode: string | null;
  createdAt: string;
}

export function listTrackedSites(dbPath?: string) {
  const data = withReadonlyUniwatchDb((db) => {
    const hasSignalLevel = hasColumn(db, 'subscriptions', 'signal_level');
    const hasDeliveryMode = hasColumn(db, 'subscriptions', 'delivery_mode');
    const selectFields = [
      'id',
      'entry_url AS entryUrl',
      'site_timezone AS siteTimezone',
      hasSignalLevel ? 'signal_level AS signalLevel' : `'all' AS signalLevel`,
      hasDeliveryMode ? 'delivery_mode AS deliveryMode' : `'immediate' AS deliveryMode`,
      'active_digest_id AS activeDigestId',
      'external_llm_consent_at AS externalLlmConsentAt',
    ].join(', ');
    const subs = db
      .prepare<[], SubscriptionRow>(
        `SELECT ${selectFields} FROM subscriptions ORDER BY created_at ASC, rowid ASC`,
      )
      .all();

    const latestScanStmt = db.prepare<[string], ScanRow>(
      `SELECT id, status, anchor_utc AS anchorUtc, finished_at AS finishedAt, coverage_json AS coverageJson
       FROM scan_runs WHERE subscription_id = ? ORDER BY rowid DESC LIMIT 1`,
    );
    const activeDigestStmt = db.prepare<[string, string], DigestRow>(
      `SELECT id, scan_run_id AS scanRunId, status, model_id AS modelId,
              brief_json AS briefJson, render_data_json AS renderDataJson,
              error_code AS errorCode, created_at AS createdAt
       FROM digests WHERE id = ? AND subscription_id = ? AND status = 'ready'`,
    );
    const latestAttemptStmt = db.prepare<
      [string, string],
      { status: string; errorCode: string | null }
    >(
      `SELECT status, error_code AS errorCode FROM digests
       WHERE subscription_id = ? AND scan_run_id = ? ORDER BY rowid DESC LIMIT 1`,
    );

    let latestSyncedAt: string | null = null;
    const sites = subs.map((sub) => {
      const scan = latestScanStmt.get(sub.id);
      const coverageObj = safeJsonParse<Record<string, unknown>>(scan?.coverageJson) ?? {};
      const activeDigest = sub.activeDigestId
        ? activeDigestStmt.get(sub.activeDigestId, sub.id)
        : undefined;
      const latestAttempt = scan ? latestAttemptStmt.get(sub.id, scan.id) : undefined;
      const brief = safeJsonParse<Record<string, unknown>>(activeDigest?.briefJson) ?? {};
      const syncedAt = scan?.finishedAt ?? activeDigest?.createdAt ?? null;
      if (syncedAt && (!latestSyncedAt || syncedAt > latestSyncedAt)) {
        latestSyncedAt = syncedAt;
      }
      return {
        subscriptionId: sub.id,
        entryUrl: sub.entryUrl,
        host: hostOf(sub.entryUrl),
        siteTimezone: sub.siteTimezone,
        signalLevel: sub.signalLevel === 'actionable_only' ? 'actionable_only' : 'all',
        deliveryMode:
          sub.deliveryMode === 'daily_digest' || sub.deliveryMode === 'weekly_digest'
            ? sub.deliveryMode
            : 'immediate',
        scanStatus: scan?.status ?? 'waiting',
        lastScanAt: scan?.finishedAt ?? null,
        activeDigestCreatedAt: activeDigest?.createdAt ?? null,
        briefText: typeof brief.text === 'string' ? brief.text : null,
        confirmedCount: typeof brief.confirmedCount === 'number' ? brief.confirmedCount : 0,
        uncertainCount: typeof brief.uncertainCount === 'number' ? brief.uncertainCount : 0,
        newCount: typeof brief.newCount === 'number' ? brief.newCount : 0,
        updatedCount: typeof brief.updatedCount === 'number' ? brief.updatedCount : 0,
        authRequired:
          coverageObj.errorCode === 'auth_required' || coverageObj.authRequired === true,
        consentRequired:
          latestAttempt?.status === 'model_failed' &&
          latestAttempt.errorCode === 'consent_required',
        hasExternalConsent: sub.externalLlmConsentAt !== null,
      };
    });

    return { sites, latestSyncedAt };
  }, dbPath);

  if (!data) {
    return {
      sites: [],
      freshness: freshness('cached'),
      coverage: coverage('website_tracker_sites', false, [
        '尚未初始化官网追踪数据库，请先在「官网追踪」页添加入口地址。',
      ]),
    };
  }

  return {
    sites: data.sites,
    freshness: freshness('cached', data.latestSyncedAt),
    coverage: coverage('website_tracker_sites', true),
  };
}

interface RenderMaterial {
  id: string;
  title: string;
  publishedAt: string;
  effectiveAt: string;
  originalUrl: string;
  attachmentUrls: string[];
  contentScope: 'full_body' | 'partial_body' | 'title_only';
  isNew: boolean;
  changes: Array<{ kind: string; before: string; after: string }>;
  textChangePendingReview?: boolean;
  archiveOnly: boolean;
  decision?: { decision: 'included' | 'excluded' | 'uncertain'; summary: string; focus: boolean };
}

export interface QueryTrackedNoticesInput {
  readonly subscriptionId?: string;
  readonly host?: string;
  readonly query?: string;
  readonly onlyFocus?: boolean;
  readonly onlyNew?: boolean;
  readonly includeArchive?: boolean;
  readonly limit?: number;
  readonly offset?: number;
  readonly asOfUtc?: string;
}

export interface TrackedNoticeSummary {
  readonly id: string;
  readonly subscriptionId: string;
  readonly host: string;
  readonly title: string;
  readonly publishedAt: string;
  readonly effectiveAt: string;
  readonly originalUrl: string;
  readonly summary: string;
  readonly contentScope: 'full_body' | 'partial_body' | 'title_only';
  readonly decision: 'included' | 'uncertain';
  readonly focus: boolean;
  readonly isNew: boolean;
  readonly archiveOnly: boolean;
  readonly attachmentCount: number;
  readonly changes: readonly { kind: string; before: string; after: string }[];
}

export function queryTrackedNotices(input: QueryTrackedNoticesInput, dbPath?: string) {
  const asOfDate = input.asOfUtc ? new Date(input.asOfUtc) : new Date();
  if (Number.isNaN(asOfDate.getTime())) {
    throw toolError('INVALID_INPUT', 'asOfUtc must be a valid ISO timestamp.');
  }
  const keyword = input.query?.trim() ?? '';
  const limit = input.limit ?? 20;
  const offset = input.offset ?? 0;

  const data = withReadonlyUniwatchDb((db) => {
    const subs = db
      .prepare<[], SubscriptionRow>(
        `SELECT id, entry_url AS entryUrl, site_timezone AS siteTimezone,
                active_digest_id AS activeDigestId, external_llm_consent_at AS externalLlmConsentAt
         FROM subscriptions ORDER BY created_at ASC, rowid ASC`,
      )
      .all()
      .filter((sub) => {
        if (input.subscriptionId && sub.id !== input.subscriptionId) return false;
        if (input.host && hostOf(sub.entryUrl).toLowerCase() !== input.host.toLowerCase()) {
          return false;
        }
        return true;
      });

    const activeDigestStmt = db.prepare<[string, string], DigestRow>(
      `SELECT id, scan_run_id AS scanRunId, status, model_id AS modelId,
              brief_json AS briefJson, render_data_json AS renderDataJson,
              error_code AS errorCode, created_at AS createdAt
       FROM digests WHERE id = ? AND subscription_id = ? AND status = 'ready'`,
    );

    let latestSyncedAt: string | null = null;
    const collected: TrackedNoticeSummary[] = [];

    for (const sub of subs) {
      if (!sub.activeDigestId) continue;
      const digest = activeDigestStmt.get(sub.activeDigestId, sub.id);
      if (!digest) continue;
      if (!latestSyncedAt || digest.createdAt > latestSyncedAt) {
        latestSyncedAt = digest.createdAt;
      }

      const host = hostOf(sub.entryUrl);
      const asOfLocalDate = localYmdInTimezone(asOfDate, sub.siteTimezone);
      const expandedStart = shiftYmd(asOfLocalDate, -6);
      const archiveStart = shiftYmd(asOfLocalDate, -13);

      const renderData = safeJsonParse<{ materials?: RenderMaterial[] }>(digest.renderDataJson);
      if (!renderData?.materials) continue;

      for (const mat of renderData.materials) {
        if (mat.effectiveAt < archiveStart || mat.effectiveAt > asOfLocalDate) continue;
        const isArchive = mat.effectiveAt < expandedStart;
        if (isArchive) {
          if (!input.includeArchive) continue;
          if (!mat.archiveOnly && mat.decision?.decision !== 'included') continue;
        } else {
          if (mat.decision?.decision !== 'included' && mat.decision?.decision !== 'uncertain') {
            continue;
          }
        }

        const focus = !isArchive && mat.decision?.focus === true;
        const summary = isArchive ? '' : (mat.decision?.summary ?? '');
        const decision: 'included' | 'uncertain' = isArchive
          ? 'included'
          : mat.decision?.decision === 'uncertain'
            ? 'uncertain'
            : 'included';

        if (input.onlyFocus && !focus) continue;
        if (input.onlyNew && !mat.isNew) continue;
        if (
          keyword &&
          !match(mat.title, keyword) &&
          !match(summary, keyword) &&
          !match(host, keyword)
        ) {
          continue;
        }

        collected.push({
          id: mat.id,
          subscriptionId: sub.id,
          host,
          title: mat.title,
          publishedAt: mat.publishedAt,
          effectiveAt: mat.effectiveAt,
          originalUrl: mat.originalUrl,
          summary,
          contentScope: mat.contentScope,
          decision,
          focus,
          isNew: mat.isNew,
          archiveOnly: isArchive,
          attachmentCount: isArchive ? 0 : mat.attachmentUrls.length,
          changes: isArchive ? [] : mat.changes,
        });
      }
    }

    collected.sort((left, right) => {
      if (left.focus !== right.focus) return left.focus ? -1 : 1;
      return (
        right.publishedAt.localeCompare(left.publishedAt) ||
        left.originalUrl.localeCompare(right.originalUrl)
      );
    });

    return {
      siteCount: subs.length,
      latestSyncedAt,
      paged: page(collected, offset, limit),
    };
  }, dbPath);

  if (!data) {
    return {
      items: [],
      total: 0,
      nextOffset: null,
      freshness: freshness('cached'),
      coverage: coverage('website_tracker_notices', false, [
        '尚未初始化官网追踪数据库，请先在「官网追踪」页添加入口地址。',
      ]),
    };
  }

  return {
    ...data.paged,
    freshness: freshness('cached', data.latestSyncedAt),
    coverage: coverage(
      'website_tracker_notices',
      data.siteCount > 0,
      data.siteCount === 0 ? ['未找到匹配的官网订阅。'] : undefined,
    ),
  };
}

export function readTrackedNotice(
  input: { readonly originalUrl: string; readonly subscriptionId?: string },
  dbPath?: string,
) {
  const result = withReadonlyUniwatchDb((db) => {
    const querySql = `
      SELECT m.id, m.subscription_id AS subscriptionId, s.entry_url AS entryUrl, m.canonical_url AS originalUrl,
             m.title, m.published_at AS publishedAt, m.effective_at AS effectiveAt,
             m.last_major_update_at AS lastMajorUpdateAt, m.key_dates_json AS keyDatesJson,
             m.content_scope AS contentScope, m.access_level AS accessLevel,
             m.cleaned_body AS bodyText, m.attachments_json AS attachmentsJson,
             m.source_channels_json AS sourceChannelsJson
      FROM messages m
      JOIN subscriptions s ON s.id = m.subscription_id
      WHERE m.canonical_url = ? AND (? IS NULL OR m.subscription_id = ?)
      LIMIT 1
    `;
    type MessageRow = {
      id: string;
      subscriptionId: string;
      entryUrl: string;
      originalUrl: string;
      title: string;
      publishedAt: string | null;
      effectiveAt: string;
      lastMajorUpdateAt: string | null;
      keyDatesJson: string;
      contentScope: string;
      accessLevel: string;
      bodyText: string | null;
      attachmentsJson: string;
      sourceChannelsJson: string;
    };

    let row = db
      .prepare<[string, string | null, string | null], MessageRow>(querySql)
      .get(input.originalUrl, input.subscriptionId ?? null, input.subscriptionId ?? null);

    if (!row) {
      row = db
        .prepare<[string, string | null, string | null], MessageRow>(
          `SELECT m.id, m.subscription_id AS subscriptionId, s.entry_url AS entryUrl, m.canonical_url AS originalUrl,
                  m.title, m.published_at AS publishedAt, m.effective_at AS effectiveAt,
                  m.last_major_update_at AS lastMajorUpdateAt, m.key_dates_json AS keyDatesJson,
                  m.content_scope AS contentScope, m.access_level AS accessLevel,
                  m.cleaned_body AS bodyText, m.attachments_json AS attachmentsJson,
                  m.source_channels_json AS sourceChannelsJson
           FROM message_url_aliases a
           JOIN messages m ON m.id = a.message_id
           JOIN subscriptions s ON s.id = m.subscription_id
           WHERE a.alias_url = ? AND (? IS NULL OR m.subscription_id = ?)
           LIMIT 1`,
        )
        .get(input.originalUrl, input.subscriptionId ?? null, input.subscriptionId ?? null);
    }

    if (!row) return undefined;

    const revisions = db
      .prepare<[string], { detectedAt: string; changeKind: string; diffSummary: string }>(
        `SELECT detected_at AS detectedAt, change_kind AS changeKind, diff_summary AS diffSummary
         FROM message_revisions WHERE message_id = ? ORDER BY detected_at DESC, rowid DESC`,
      )
      .all(row.id)
      .map((rev) => ({
        detectedAt: rev.detectedAt,
        changeKind: rev.changeKind,
        changes: safeJsonParse<unknown[]>(rev.diffSummary) ?? [],
      }));

    return {
      subscriptionId: row.subscriptionId,
      entryUrl: row.entryUrl,
      host: hostOf(row.entryUrl),
      title: row.title,
      publishedAt: row.publishedAt,
      effectiveAt: row.effectiveAt,
      lastMajorUpdateAt: row.lastMajorUpdateAt,
      originalUrl: row.originalUrl,
      contentScope: row.contentScope,
      accessLevel: row.accessLevel,
      bodyText: row.bodyText ?? '',
      attachmentUrls: safeJsonParse<string[]>(row.attachmentsJson) ?? [],
      sourceChannels: safeJsonParse<string[]>(row.sourceChannelsJson) ?? [],
      keyDates: safeJsonParse<Record<string, unknown>>(row.keyDatesJson) ?? {},
      revisions,
      freshness: freshness('cached', row.lastMajorUpdateAt ?? row.effectiveAt),
      coverage: coverage('website_tracker_notice_detail', row.contentScope === 'full_body'),
    };
  }, dbPath);

  if (!result) {
    throw toolError(
      'NOT_FOUND',
      '未在本地缓存中找到该官网公告，请先使用 query_notices 获取原文链接。',
    );
  }
  return result;
}

export function listTrackedTopics(dbPath?: string) {
  const data = withReadonlyUniwatchDb((db) => {
    if (!hasTable(db, 'topic_alerts')) {
      return { topics: [], supported: false };
    }
    const countStmt = hasTable(db, 'topic_alert_matches')
      ? db.prepare<[string], { cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM topic_alert_matches tam
           JOIN messages m ON m.id = tam.message_id
           WHERE tam.topic_alert_id = ? AND m.access_level = 'public'`,
        )
      : undefined;
    const rows = db
      .prepare<
        [],
        {
          id: string;
          name: string;
          queryText: string;
          signalLevel: string;
          deliveryMode: string;
          enabled: number;
          lastEvaluatedAt: string | null;
        }
      >(
        `SELECT id, name, query_text AS queryText, signal_level AS signalLevel,
                delivery_mode AS deliveryMode, enabled, last_evaluated_at AS lastEvaluatedAt
         FROM topic_alerts ORDER BY created_at DESC, rowid DESC`,
      )
      .all();
    return {
      supported: true,
      topics: rows.map((row) => ({
        id: row.id,
        name: row.name,
        queryText: row.queryText,
        signalLevel: row.signalLevel,
        deliveryMode: row.deliveryMode,
        enabled: row.enabled === 1,
        lastEvaluatedAt: row.lastEvaluatedAt,
        matchCount: countStmt ? (countStmt.get(row.id)?.cnt ?? 0) : 0,
      })),
    };
  }, dbPath);

  if (!data || !data.supported) {
    return {
      topics: [],
      freshness: freshness('cached'),
      coverage: coverage('website_tracker_topics', false, ['当前数据库尚未初始化跨站主题追踪表。']),
    };
  }
  return {
    topics: data.topics,
    freshness: freshness('cached'),
    coverage: coverage('website_tracker_topics', true),
  };
}

export function queryTopicMatches(
  input: { readonly topicAlertId?: string; readonly limit?: number; readonly offset?: number },
  dbPath?: string,
) {
  const limit = input.limit ?? 20;
  const offset = input.offset ?? 0;
  const data = withReadonlyUniwatchDb((db) => {
    if (!hasTable(db, 'topic_alerts') || !hasTable(db, 'topic_alert_matches')) {
      return { supported: false, items: [] };
    }
    const rows = db
      .prepare<
        [string | null, string | null],
        {
          topicAlertId: string;
          topicName: string;
          messageId: string;
          subscriptionId: string;
          entryUrl: string;
          title: string;
          publishedAt: string | null;
          effectiveAt: string;
          originalUrl: string;
          contentScope: string;
          matchedAt: string;
        }
      >(
        `SELECT tam.topic_alert_id AS topicAlertId, ta.name AS topicName,
                m.id AS messageId, m.subscription_id AS subscriptionId,
                s.entry_url AS entryUrl, m.title, m.published_at AS publishedAt,
                m.effective_at AS effectiveAt, m.canonical_url AS originalUrl,
                m.content_scope AS contentScope, tam.matched_at AS matchedAt
         FROM topic_alert_matches tam
         JOIN topic_alerts ta ON ta.id = tam.topic_alert_id
         JOIN messages m ON m.id = tam.message_id
         JOIN subscriptions s ON s.id = m.subscription_id
         WHERE m.access_level = 'public' AND (? IS NULL OR tam.topic_alert_id = ?)
         ORDER BY m.effective_at DESC, tam.matched_at DESC`,
      )
      .all(input.topicAlertId ?? null, input.topicAlertId ?? null);
    return {
      supported: true,
      items: rows.map((row) => ({
        topicAlertId: row.topicAlertId,
        topicName: row.topicName,
        messageId: row.messageId,
        subscriptionId: row.subscriptionId,
        host: hostOf(row.entryUrl),
        title: row.title,
        publishedAt: row.publishedAt ?? row.effectiveAt,
        effectiveAt: row.effectiveAt,
        originalUrl: row.originalUrl,
        contentScope: row.contentScope,
        matchedAt: row.matchedAt,
      })),
    };
  }, dbPath);

  if (!data || !data.supported) {
    return {
      items: [],
      total: 0,
      nextOffset: null,
      freshness: freshness('cached'),
      coverage: coverage('website_tracker_topic_matches', false, [
        '当前数据库尚未初始化跨站主题追踪表。',
      ]),
    };
  }
  return {
    ...page(data.items, offset, limit),
    freshness: freshness('cached'),
    coverage: coverage('website_tracker_topic_matches', true),
  };
}
