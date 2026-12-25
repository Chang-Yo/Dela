import type {
  AcquisitionSnapshot,
  DeliveryPolicy,
  DigestPublication,
  TrackerStatus,
} from '@uni-watch/core';
import type {
  WebsiteTrackerCard,
  WebsiteTrackerCardStatus,
  WebsiteTrackerCoverageGap,
  WebsiteTrackerDeliveryPolicy,
  WebsiteTrackerDigestView,
  WebsiteTrackerPost,
  WebsiteTrackerPostChange,
  WebsiteTrackerPostChangeKind,
  WebsiteTrackerTopicGroup,
} from '../contract';

type RenderData = NonNullable<DigestPublication['renderData']>;
type RenderMaterial = RenderData['materials'][number];

const CHANGE_KINDS = new Set<WebsiteTrackerPostChangeKind>([
  'deadline',
  'event_time',
  'location',
  'eligibility',
  'application_method',
  'attachment',
]);

const COVERAGE_REASON_LABELS: Record<string, string> = {
  timeout: '连接超时',
  requires_js_rendering: '需浏览器渲染，未取得可用内容',
  render_timeout: '浏览器渲染超时',
  render_error: '浏览器渲染失败',
};

const DIGEST_RELEVANT_COVERAGE_RE =
  /通知|公告|通告|新闻|动态|快讯|要闻|学术|讲座|报告|活动|教务|招生|党建|招聘|公示|简章|竞赛|奖学金|tzgg|tztg|xwtg|xw|news|notice|lecture|event/i;
const NON_DIGEST_COVERAGE_LABEL_RE =
  /(?:届(?:本科|硕士|博士|本硕|硕博)?校友|校友|院士|概况|简介|介绍|沿革|历程|学院领导|组织架构|行政机构|机构设置|党委概况|工会组织|理论学习|师资队伍|教师名录|国家级人才|双聘教师|退休教师|科研概况|研究机构|平台基地|专业介绍|培养方案|课程信息|学籍管理|规章制度|办事指南|下载专区|投票系统|学院视频|专题视频|管理服务|产业界|联系我们|关于我们|知名校友|校友风采|校友天地|校友基金)/i;
const NON_DIGEST_COVERAGE_PATH_RE =
  /\/(?:zmxy|xyfc|xytd|xyjj|xyjji|xygk|lsyg|xyld|zzjg|xzjg|ybgs|dwgk|ghzz|llxx|szdw|jsml|jiaoshiml|lyys|ysz|kygk|yjjg|ptjd|pyfa|kcxx|zyjs|gzzd|bszn|xzzq|tpxy|xysp|ztsp|lxwm|gywm|about|faculty|people|alumni|contact|download|video)(?:[-_/]|$|\.)/i;

export function hostOf(url: string): string {
  return URL.parse(url)?.hostname ?? url;
}

function normalizeUrlHref(url: string): string {
  return URL.parse(url)?.href ?? url;
}

function collectVerificationUrls(coverage: Record<string, unknown>): Set<string> {
  const urls = new Set<string>();
  for (const key of ['failedChannels', 'failedTasks']) {
    const tasks = coverage[key];
    if (!Array.isArray(tasks)) continue;
    for (const raw of tasks) {
      if (!raw || typeof raw !== 'object') continue;
      const task = raw as { url?: unknown; reason?: unknown };
      if (typeof task.url === 'string' && task.reason === 'verification_required') {
        urls.add(normalizeUrlHref(task.url));
      }
    }
  }
  return urls;
}

function extractCoverageGaps(coverage: Record<string, unknown>): WebsiteTrackerCoverageGap[] {
  const seen = new Set<string>();
  const gaps: WebsiteTrackerCoverageGap[] = [];
  for (const key of ['failedChannels', 'failedTasks', 'skippedTasks']) {
    const tasks = coverage[key];
    if (!Array.isArray(tasks)) continue;
    for (const raw of tasks) {
      if (!raw || typeof raw !== 'object') continue;
      const task = raw as {
        url?: unknown;
        kind?: unknown;
        label?: unknown;
        reason?: unknown;
        httpStatus?: unknown;
      };
      if (typeof task.url !== 'string' || typeof task.reason !== 'string') continue;
      if (key !== 'skippedTasks' && task.reason === 'verification_required') continue;
      const url = normalizeUrlHref(task.url);
      const rawLabel =
        typeof task.label === 'string' && task.label.trim() ? task.label.trim() : url;
      const pathname = URL.parse(url)?.pathname ?? '';
      if (
        (NON_DIGEST_COVERAGE_LABEL_RE.test(rawLabel) ||
          NON_DIGEST_COVERAGE_PATH_RE.test(pathname)) &&
        !DIGEST_RELEVANT_COVERAGE_RE.test(rawLabel)
      ) {
        continue;
      }
      if (key === 'skippedTasks') {
        const kind = typeof task.kind === 'string' ? task.kind : '';
        if (kind === 'channel' && !DIGEST_RELEVANT_COVERAGE_RE.test(`${rawLabel} ${pathname}`)) {
          continue;
        }
      }
      const reason =
        key === 'skippedTasks'
          ? '本轮抓取预算已用完'
          : (COVERAGE_REASON_LABELS[task.reason] ??
            (typeof task.httpStatus === 'number' ? `HTTP ${task.httpStatus}` : task.reason));
      const dedupeKey = `${url}\n${reason}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const label = rawLabel.length > 60 ? `${rawLabel.slice(0, 59)}…` : rawLabel;
      gaps.push({ label, reason, url });
    }
  }
  const interval = coverage.unscannedInterval;
  if (interval && typeof interval === 'object') {
    const rec = interval as { start?: unknown; end?: unknown };
    if (typeof rec.start === 'string' && typeof rec.end === 'string') {
      gaps.push({ label: `${rec.start} 至 ${rec.end}`, reason: '窗口未回溯' });
    }
  }
  return gaps;
}

function sortPosts(left: WebsiteTrackerPost, right: WebsiteTrackerPost): number {
  if (left.focus !== right.focus) return left.focus ? -1 : 1;
  if (left.decision !== right.decision) return left.decision === 'included' ? -1 : 1;
  return (
    right.publishedAt.localeCompare(left.publishedAt) ||
    left.originalUrl.localeCompare(right.originalUrl)
  );
}

function projectPostsFromRenderData(
  subscriptionId: string,
  host: string,
  renderData: RenderData,
): {
  posts: WebsiteTrackerPost[];
  archivePosts: WebsiteTrackerPost[];
  groups: WebsiteTrackerTopicGroup[];
  coverageGaps: WebsiteTrackerCoverageGap[];
} {
  const coverageObj = (renderData.coverage ?? {}) as Record<string, unknown>;
  const verificationUrls = collectVerificationUrls(coverageObj);
  const posts: WebsiteTrackerPost[] = [];
  const archivePosts: WebsiteTrackerPost[] = [];

  for (const material of renderData.materials as readonly RenderMaterial[]) {
    const wechatAuthRequired =
      material.contentScope === 'title_only' &&
      verificationUrls.has(normalizeUrlHref(material.originalUrl));

    if (material.archiveOnly) {
      archivePosts.push({
        id: material.id,
        subscriptionId,
        host,
        title: material.title,
        publishedAt: material.publishedAt,
        effectiveAt: material.effectiveAt,
        originalUrl: material.originalUrl,
        summary: '',
        attachmentUrls: [],
        contentScope: material.contentScope,
        decision: 'included',
        focus: false,
        isNew: false,
        archiveOnly: true,
        wechatAuthRequired,
        textChangePendingReview: false,
        changes: [],
      });
      continue;
    }

    const decision = material.decision?.decision;
    if (decision !== 'included' && decision !== 'uncertain') continue;

    posts.push({
      id: material.id,
      subscriptionId,
      host,
      title: material.title,
      publishedAt: material.publishedAt,
      effectiveAt: material.effectiveAt,
      originalUrl: material.originalUrl,
      summary: material.decision?.summary ?? '',
      attachmentUrls: material.attachmentUrls,
      contentScope: material.contentScope,
      decision,
      focus: material.decision?.focus === true,
      isNew: material.isNew,
      archiveOnly: false,
      wechatAuthRequired,
      textChangePendingReview: material.textChangePendingReview === true,
      changes: material.changes,
    });
  }

  posts.sort(sortPosts);
  archivePosts.sort(
    (a, b) =>
      b.publishedAt.localeCompare(a.publishedAt) || a.originalUrl.localeCompare(b.originalUrl),
  );

  return {
    posts,
    archivePosts,
    groups: renderData.groups.map((group) => ({
      title: group.title,
      summary: group.summary,
      itemIds: group.itemIds,
    })),
    coverageGaps: extractCoverageGaps(coverageObj),
  };
}

function parseChanges(raw: unknown): WebsiteTrackerPostChange[] {
  if (!Array.isArray(raw)) return [];
  const changes: WebsiteTrackerPostChange[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { kind?: unknown; before?: unknown; after?: unknown };
    if (
      typeof rec.kind === 'string' &&
      CHANGE_KINDS.has(rec.kind as WebsiteTrackerPostChangeKind) &&
      typeof rec.before === 'string' &&
      typeof rec.after === 'string'
    ) {
      changes.push({
        kind: rec.kind as WebsiteTrackerPostChangeKind,
        before: rec.before,
        after: rec.after,
      });
    }
  }
  return changes;
}

function projectPostsFallback(
  subscriptionId: string,
  host: string,
  briefObj: Record<string, unknown>,
  scanMaterials: AcquisitionSnapshot | undefined,
  fallbackCoverage: Record<string, unknown>,
): {
  posts: WebsiteTrackerPost[];
  archivePosts: WebsiteTrackerPost[];
  groups: WebsiteTrackerTopicGroup[];
  coverageGaps: WebsiteTrackerCoverageGap[];
} {
  const coverageObj = (scanMaterials?.coverage ?? fallbackCoverage) as Record<string, unknown>;
  const verificationUrls = collectVerificationUrls(coverageObj);
  const rawItems = Array.isArray(briefObj.items) ? briefObj.items : [];
  const briefById = new Map<string, { title: string; summary: string }>();
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { id?: unknown; title?: unknown; summary?: unknown };
    if (typeof rec.id === 'string' && typeof rec.title === 'string') {
      briefById.set(rec.id, {
        title: rec.title,
        summary: typeof rec.summary === 'string' ? rec.summary : '',
      });
    }
  }

  const rawGroups = Array.isArray(briefObj.groups) ? briefObj.groups : [];
  const groups: WebsiteTrackerTopicGroup[] = [];
  for (const group of rawGroups) {
    if (!group || typeof group !== 'object') continue;
    const rec = group as { title?: unknown; summary?: unknown; itemIds?: unknown };
    if (
      typeof rec.title === 'string' &&
      typeof rec.summary === 'string' &&
      Array.isArray(rec.itemIds)
    ) {
      groups.push({
        title: rec.title,
        summary: rec.summary,
        itemIds: rec.itemIds.filter((id): id is string => typeof id === 'string'),
      });
    }
  }

  if (!scanMaterials) {
    return {
      posts: [],
      archivePosts: [],
      groups,
      coverageGaps: extractCoverageGaps(coverageObj),
    };
  }

  const ordered = [...scanMaterials.materials]
    .map((m) => ({
      originalUrl: normalizeUrlHref(m.originalUrl),
      payload: m.payload as Record<string, unknown>,
    }))
    .sort((left, right) => {
      const lp = typeof left.payload.publishedAt === 'string' ? left.payload.publishedAt : '';
      const rp = typeof right.payload.publishedAt === 'string' ? right.payload.publishedAt : '';
      return rp.localeCompare(lp) || left.originalUrl.localeCompare(right.originalUrl);
    });

  const posts: WebsiteTrackerPost[] = [];
  const archivePosts: WebsiteTrackerPost[] = [];

  ordered.forEach((item, index) => {
    const id = `M${index + 1}`;
    const p = item.payload;
    const title = typeof p.title === 'string' ? p.title.trim() : '';
    const publishedAt = typeof p.publishedAt === 'string' ? p.publishedAt : '';
    if (!title || !publishedAt) return;
    const contentScope =
      p.contentScope === 'partial_body' || p.contentScope === 'title_only'
        ? p.contentScope
        : 'full_body';
    const archiveOnly = p.archiveOnly === true;
    const wechatAuthRequired =
      contentScope === 'title_only' && verificationUrls.has(item.originalUrl);

    if (archiveOnly) {
      archivePosts.push({
        id,
        subscriptionId,
        host,
        title,
        publishedAt,
        effectiveAt: typeof p.effectiveAt === 'string' ? p.effectiveAt : publishedAt,
        originalUrl: item.originalUrl,
        summary: '',
        attachmentUrls: [],
        contentScope,
        decision: 'included',
        focus: false,
        isNew: false,
        archiveOnly: true,
        wechatAuthRequired,
        textChangePendingReview: false,
        changes: [],
      });
      return;
    }

    const matched = briefById.get(id);
    if (!matched) return;

    posts.push({
      id,
      subscriptionId,
      host,
      title: matched.title || title,
      publishedAt,
      effectiveAt: typeof p.effectiveAt === 'string' ? p.effectiveAt : publishedAt,
      originalUrl: item.originalUrl,
      summary: matched.summary,
      attachmentUrls: Array.isArray(p.attachmentUrls)
        ? p.attachmentUrls.filter((u): u is string => typeof u === 'string')
        : [],
      contentScope,
      decision: 'included',
      focus: false,
      isNew: p.isNew === true,
      archiveOnly: false,
      wechatAuthRequired,
      textChangePendingReview: p.textChangePendingReview === true,
      changes: parseChanges(p.changes),
    });
  });

  posts.sort(sortPosts);
  return {
    posts,
    archivePosts,
    groups,
    coverageGaps: extractCoverageGaps(coverageObj),
  };
}

export function toWebsiteTrackerCard(
  status: TrackerStatus,
  digest: DigestPublication | undefined,
  scanMaterials?: AcquisitionSnapshot,
  deliveryPolicy?: DeliveryPolicy | WebsiteTrackerDeliveryPolicy,
): WebsiteTrackerCard {
  const coverage = (
    status.scan?.coverage && typeof status.scan.coverage === 'object' ? status.scan.coverage : {}
  ) as Record<string, unknown>;
  const authRequired = coverage.errorCode === 'auth_required' || coverage.authRequired === true;
  const consentRequired =
    status.latestDigest?.status === 'model_failed' &&
    status.latestDigest.errorCode === 'consent_required';
  const latestErrorCode =
    status.scan?.status === 'acquire_failed'
      ? typeof coverage.errorCode === 'string'
        ? coverage.errorCode
        : 'acquire_failed'
      : status.latestDigest?.status === 'model_failed'
        ? (status.latestDigest.errorCode ?? 'model_failed')
        : null;

  let cardStatus: WebsiteTrackerCardStatus = 'waiting';
  if (status.scan?.status === 'running') cardStatus = 'scanning';
  else if (
    status.scan?.status === 'acquire_failed' ||
    status.latestDigest?.status === 'model_failed'
  )
    cardStatus = 'failed';
  else if (status.scan?.status === 'partial_acquired') cardStatus = 'partial';
  else if (digest) cardStatus = 'synced';

  const briefObj = (digest?.brief && typeof digest.brief === 'object' ? digest.brief : {}) as {
    text?: unknown;
    headline?: unknown;
    confirmedCount?: unknown;
    uncertainCount?: unknown;
    newCount?: unknown;
    updatedCount?: unknown;
  };
  const confirmedCount = typeof briefObj.confirmedCount === 'number' ? briefObj.confirmedCount : 0;
  const uncertainCount = typeof briefObj.uncertainCount === 'number' ? briefObj.uncertainCount : 0;
  const briefText =
    typeof briefObj.text === 'string' && briefObj.text.trim()
      ? briefObj.text.trim()
      : typeof briefObj.headline === 'string' && briefObj.headline.trim()
        ? briefObj.headline.trim()
        : `已同步 ${confirmedCount} 条确认公告`;

  let digestView: WebsiteTrackerDigestView | null = null;
  if (digest) {
    const host = hostOf(status.entryUrl);
    const projected = digest.renderData
      ? projectPostsFromRenderData(status.subscriptionId, host, digest.renderData)
      : projectPostsFallback(
          status.subscriptionId,
          host,
          briefObj as Record<string, unknown>,
          scanMaterials,
          coverage,
        );
    const newCount =
      typeof briefObj.newCount === 'number'
        ? briefObj.newCount
        : projected.posts.filter((post) => post.isNew).length;
    const updatedCount =
      typeof briefObj.updatedCount === 'number'
        ? briefObj.updatedCount
        : projected.posts.filter((post) => post.changes.length > 0).length;
    const window = digest.renderData?.window ?? scanMaterials?.window;

    digestView = {
      id: digest.id,
      scanRunId: digest.scanRunId,
      modelId: digest.modelId,
      brief: briefText,
      fullMarkdown: digest.fullMarkdown,
      confirmedCount,
      uncertainCount,
      newCount,
      updatedCount,
      windowStart: window?.start ?? null,
      windowEnd: window?.end ?? null,
      posts: projected.posts,
      archivePosts: projected.archivePosts,
      groups: projected.groups,
      coverageGaps: projected.coverageGaps,
      createdAt: digest.createdAt,
    };
  }

  return {
    subscriptionId: status.subscriptionId,
    entryUrl: status.entryUrl,
    siteTimezone: status.siteTimezone,
    signalLevel: status.signalLevel ?? 'all',
    deliveryPolicy: deliveryPolicy ?? { mode: 'immediate', hourLocal: 8, weekday: 1 },
    status: cardStatus,
    authRequired,
    consentRequired,
    canRetryModel: status.latestDigest?.status === 'model_failed',
    latestErrorCode,
    externalLlmConsentAt: status.externalLlmConsentAt,
    digest: digestView,
  };
}
