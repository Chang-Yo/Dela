import { BrowserWindow, powerMonitor, session, type Session } from 'electron';
import { join } from 'node:path';
import type {
  AcquisitionSnapshot,
  AuthSessionResolver,
  DigestModel,
  DigestPublication,
  TrackerEngine,
  TrackerStatus,
} from '@uni-watch/core';
import type { ElectronSessionLike } from '@uni-watch/core/electron';
import { completeWithProvider } from '../../../core/agent/pi';
import type { StoredLlmProvider } from '../../../core/agent/llm-config';
import { usableLlmProviders } from '../../../core/agent/providers';
import { emit, hostPorts } from '../../../core/ports';
import {
  publishNotificationState,
  saveNotificationRefresh,
  systemNotifyItem,
  upsertNotification,
  type NoticeLink,
  type NoticeSource,
} from '../../../modules/notifications';
import { CampusAuthError, campusRequest, getCampusSession } from '../../campus';
import {
  websiteTrackerContract,
  type WebsiteTrackerCard,
  type WebsiteTrackerCardStatus,
  type WebsiteTrackerCoverageGap,
  type WebsiteTrackerDigestView,
  type WebsiteTrackerPost,
  type WebsiteTrackerPostChange,
  type WebsiteTrackerPostChangeKind,
  type WebsiteTrackerTopicGroup,
} from '../contract';

type CoreModule = typeof import('@uni-watch/core');
type ElectronModule = typeof import('@uni-watch/core/electron');
type RenderData = NonNullable<DigestPublication['renderData']>;
type RenderMaterial = RenderData['materials'][number];

const DEFAULT_CAMPUS_DOMAINS = ['my.sjtu.edu.cn', 'i.sjtu.edu.cn', 'oc.sjtu.edu.cn'] as const;
const DEFAULT_LOGIN_ERROR = '校园登录会话已失效，请重新登录后再试';
const ACCOUNT_KEY = 'local';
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

let corePromise: Promise<CoreModule> | undefined;
let electronPromise: Promise<ElectronModule> | undefined;

function loadCore(): Promise<CoreModule> {
  corePromise ??= import('@uni-watch/core');
  return corePromise;
}

function loadElectronRenderer(): Promise<ElectronModule> {
  electronPromise ??= import('@uni-watch/core/electron');
  return electronPromise;
}

function isCampusAuthFailure(error: unknown): boolean {
  if (error instanceof CampusAuthError) return true;
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'CampusAuthError' ||
    error.constructor?.name === 'CampusAuthError' ||
    error.message === DEFAULT_LOGIN_ERROR
  );
}

function hostOf(url: string): string {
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

export function createWebsiteCampusAuthResolver(
  FetchErrorCtor: CoreModule['FetchError'],
  allowedDomains: readonly string[] = DEFAULT_CAMPUS_DOMAINS,
): AuthSessionResolver {
  const domains = allowedDomains
    .map((d) => d.trim().replace(/^\.+/, '').toLowerCase())
    .filter(Boolean);
  return {
    cachePartition: 'dela-campus',
    match(url: URL): boolean {
      const host = url.hostname.toLowerCase();
      return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
    },
    async fetchWithSession({ url, headers, signal }) {
      if (signal.aborted) throw signal.reason ?? new Error('Aborted');
      const cleanHeaders: Record<string, string> = {};
      for (const [key, value] of Object.entries(headers)) {
        if (value !== undefined) cleanHeaders[key] = value;
      }
      const html = await new Promise<string>((resolve, reject) => {
        const onAbort = () => reject(signal.reason ?? new Error('Aborted'));
        signal.addEventListener('abort', onAbort, { once: true });
        getCampusSession()
          .then((campus) =>
            campusRequest(campus, url.href, {
              service: '校园网站',
              loginError: DEFAULT_LOGIN_ERROR,
              method: 'GET',
              headers: cleanHeaders,
            }),
          )
          .then(
            (body) => {
              signal.removeEventListener('abort', onAbort);
              resolve(body);
            },
            (error) => {
              signal.removeEventListener('abort', onAbort);
              if (isCampusAuthFailure(error)) {
                reject(
                  new FetchErrorCtor(
                    'auth_required',
                    error instanceof Error ? error.message : DEFAULT_LOGIN_ERROR,
                    { url: url.href, cause: error },
                  ),
                );
                return;
              }
              reject(error);
            },
          );
      });
      return {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: (async function* () {
          yield Buffer.from(html, 'utf8');
        })(),
      };
    },
  };
}

export function createDelaDigestModel(
  core: Pick<CoreModule, 'createTextCompletionDigestModel' | 'isLoopbackBaseUrl'>,
  getProviders: () => readonly StoredLlmProvider[] = () => usableLlmProviders(),
  complete: typeof completeWithProvider = completeWithProvider,
): DigestModel | undefined {
  const provider = getProviders().find((item) => item.models.length > 0);
  if (!provider) return undefined;
  const modelId = provider.models[0]!;
  return core.createTextCompletionDigestModel({
    id: `${provider.id}:${modelId}`,
    isExternalCloud: provider.baseUrl ? !core.isLoopbackBaseUrl(provider.baseUrl) : true,
    complete: ({ system, user, signal }) => complete({ provider, modelId, system, user, signal }),
  });
}

export function toWebsiteTrackerCard(
  status: TrackerStatus,
  digest: DigestPublication | undefined,
  scanMaterials?: AcquisitionSnapshot,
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
    status: cardStatus,
    authRequired,
    consentRequired,
    canRetryModel: status.latestDigest?.status === 'model_failed',
    latestErrorCode,
    externalLlmConsentAt: status.externalLlmConsentAt,
    digest: digestView,
  };
}

let enginePromise: Promise<TrackerEngine> | undefined;
let activeEngine: TrackerEngine | undefined;
let unbindPowerMonitor: (() => void) | undefined;
const seenDigestBySubscription = new Map<string, string>();

async function ensureEngine(): Promise<TrackerEngine> {
  if (activeEngine) return activeEngine;
  enginePromise ??= (async () => {
    const [core, electronRendererMod] = await Promise.all([loadCore(), loadElectronRenderer()]);
    const electronSessions = new WeakMap<ElectronSessionLike, Session>();
    const pageRenderer = electronRendererMod.createElectronPageRenderer({
      settleDelayMs: 250,
      timeoutMs: 15_000,
      async createEphemeralSession(partition) {
        const isolated = session.fromPartition(partition);
        const handle: ElectronSessionLike = {
          clearStorageData: () => isolated.clearStorageData(),
        };
        electronSessions.set(handle, isolated);
        return handle;
      },
      async createWindow(windowOptions) {
        const rawSession = electronSessions.get(windowOptions.webPreferences.session);
        if (!rawSession) throw new Error('官网追踪渲染会话未初始化');
        const win = new BrowserWindow({
          show: false,
          webPreferences: {
            sandbox: windowOptions.webPreferences.sandbox,
            contextIsolation: windowOptions.webPreferences.contextIsolation,
            nodeIntegration: windowOptions.webPreferences.nodeIntegration,
            javascript: windowOptions.webPreferences.javascript,
            session: rawSession,
          },
        });
        return {
          loadURL: (url) => win.loadURL(url),
          webContents: {
            executeJavaScript: (code) => win.webContents.executeJavaScript(code),
          },
          destroy: () => {
            if (!win.isDestroyed()) win.destroy();
          },
        };
      },
    });

    const engine = core.createTrackerEngine({
      dbPath: join(hostPorts().paths.userData(), 'uniwatch.sqlite'),
      model: () => createDelaDigestModel(core),
      authSessionResolver: createWebsiteCampusAuthResolver(core.FetchError),
      pageRenderer,
      parseWorkerMode: 'inline',
      network: { allowFakeIpProxy: true },
    });
    engine.registerSiteParser(core.sjtuJwcParser);

    const broadcastList = async () => {
      try {
        const list = await collectCards(engine);
        emit(websiteTrackerContract, 'list', list);
      } catch {
        // Ignore broadcasts during shutdown.
      }
    };

    engine.on('digest.updated', ({ subscriptionId }) => {
      void (async () => {
        const status = await engine.getSubscriptionStatus(subscriptionId);
        if (status) {
          const digest = await engine.getActiveDigest(subscriptionId);
          const scanMaterials =
            digest && !digest.renderData
              ? await engine.getScanMaterials(subscriptionId, digest.scanRunId)
              : undefined;
          const card = toWebsiteTrackerCard(status, digest, scanMaterials);
          if (card.digest) {
            const host = hostOf(card.entryUrl);
            const noticeId = `website:${subscriptionId}:${card.digest.id}`;
            upsertNotification(
              'website',
              ACCOUNT_KEY,
              noticeId,
              host,
              card.digest.brief,
              card.digest.createdAt,
              { subscriptionId },
              'message',
              card.digest.confirmedCount + card.digest.uncertainCount,
            );
            saveNotificationRefresh('website', ACCOUNT_KEY, null);
            publishNotificationState();

            const hadPrevious = seenDigestBySubscription.has(subscriptionId);
            const previousDigestId = seenDigestBySubscription.get(subscriptionId);
            seenDigestBySubscription.set(subscriptionId, card.digest.id);
            if (
              hadPrevious &&
              previousDigestId !== card.digest.id &&
              (card.digest.newCount > 0 || card.digest.updatedCount > 0)
            ) {
              systemNotifyItem(
                {
                  id: noticeId,
                  source: 'website',
                  title: `${host} 有新公告`,
                  href: { subscriptionId },
                },
                card.digest.brief,
              );
              emit(websiteTrackerContract, 'alert', {
                kind: 'updates',
                subscriptionId,
                host,
                title: `${host} 有新公告`,
                description: card.digest.brief,
              });
            }
          }
        }
        await broadcastList();
      })();
    });
    engine.on('scan.started', () => void broadcastList());
    engine.on('scan.completed', () => void broadcastList());
    engine.on('scan.failed', () => void broadcastList());
    engine.on('auth.expired', ({ subscriptionId }) => {
      void (async () => {
        const status = await engine.getSubscriptionStatus(subscriptionId);
        const host = status ? hostOf(status.entryUrl) : subscriptionId;
        emit(websiteTrackerContract, 'alert', {
          kind: 'auth_required',
          subscriptionId,
          host,
          title: `${host} 需要重新登录`,
          description: '校园登录会话已失效，请在官网追踪页完成登录后手动刷新。',
        });
        await broadcastList();
      })();
    });
    engine.on('consent.required', ({ subscriptionId }) => {
      void (async () => {
        const status = await engine.getSubscriptionStatus(subscriptionId);
        const host = status ? hostOf(status.entryUrl) : subscriptionId;
        emit(websiteTrackerContract, 'alert', {
          kind: 'consent_required',
          subscriptionId,
          host,
          title: `${host} 等待授权生成摘要`,
          description: '受限校园公告外发云端模型前需要你确认授权。',
        });
        await broadcastList();
      })();
    });

    unbindPowerMonitor?.();
    unbindPowerMonitor = electronRendererMod.bindElectronPowerMonitor(powerMonitor, engine);
    activeEngine = engine;
    return engine;
  })().catch((error) => {
    unbindPowerMonitor?.();
    unbindPowerMonitor = undefined;
    enginePromise = undefined;
    throw error;
  });
  return enginePromise;
}

async function collectCards(engine: TrackerEngine): Promise<readonly WebsiteTrackerCard[]> {
  const statuses = await engine.listSubscriptions();
  return Promise.all(
    statuses.map(async (status) => {
      const digest = await engine.getActiveDigest(status.subscriptionId);
      const scanMaterials =
        digest && !digest.renderData
          ? await engine.getScanMaterials(status.subscriptionId, digest.scanRunId)
          : undefined;
      return toWebsiteTrackerCard(status, digest, scanMaterials);
    }),
  );
}

export async function listWebsiteCards(): Promise<readonly WebsiteTrackerCard[]> {
  const engine = await ensureEngine();
  return collectCards(engine);
}

export async function addWebsiteSite(input: {
  entryUrl: string;
  preference?: string;
}): Promise<WebsiteTrackerCard> {
  const engine = await ensureEngine();
  const job = await engine.subscribe({
    entryUrl: input.entryUrl,
    preference: input.preference,
  });
  const status = await engine.getSubscriptionStatus(job.subscriptionId);
  if (!status) throw new Error('创建官网订阅失败');
  const cards = await collectCards(engine);
  emit(websiteTrackerContract, 'list', cards);
  const digest = await engine.getActiveDigest(job.subscriptionId);
  const scanMaterials =
    digest && !digest.renderData
      ? await engine.getScanMaterials(job.subscriptionId, digest.scanRunId)
      : undefined;
  return toWebsiteTrackerCard(status, digest, scanMaterials);
}

async function runAndBroadcast(
  action: (engine: TrackerEngine) => Promise<unknown>,
): Promise<readonly WebsiteTrackerCard[]> {
  const engine = await ensureEngine();
  await action(engine);
  const cards = await collectCards(engine);
  emit(websiteTrackerContract, 'list', cards);
  return cards;
}

export function refreshWebsiteSite(subscriptionId: string): Promise<readonly WebsiteTrackerCard[]> {
  return runAndBroadcast((engine) => engine.requestRefresh(subscriptionId, { trigger: 'manual' }));
}

export function updateWebsitePreference(input: {
  subscriptionId: string;
  preference: string;
}): Promise<readonly WebsiteTrackerCard[]> {
  return runAndBroadcast((engine) =>
    engine.updatePreference(input.subscriptionId, input.preference),
  );
}

export function removeWebsiteSite(subscriptionId: string): Promise<readonly WebsiteTrackerCard[]> {
  seenDigestBySubscription.delete(subscriptionId);
  return runAndBroadcast((engine) => engine.unsubscribe(subscriptionId));
}

export function grantWebsiteConsent(
  subscriptionId: string,
): Promise<readonly WebsiteTrackerCard[]> {
  return runAndBroadcast(async (engine) => {
    await engine.grantExternalLlmConsent(subscriptionId);
    await engine.retryDigestGeneration(subscriptionId);
  });
}

export function retryWebsiteModel(subscriptionId: string): Promise<readonly WebsiteTrackerCard[]> {
  return runAndBroadcast((engine) => engine.retryDigestGeneration(subscriptionId));
}

export async function startWebsiteTracker(): Promise<void> {
  const engine = await ensureEngine();
  const existing = await engine.listSubscriptions();
  for (const status of existing) {
    if (status.activeDigestId) {
      seenDigestBySubscription.set(status.subscriptionId, status.activeDigestId);
    }
  }
  await engine.start();
}

export async function stopWebsiteTracker(): Promise<void> {
  seenDigestBySubscription.clear();
  unbindPowerMonitor?.();
  unbindPowerMonitor = undefined;
  if (!activeEngine) return;
  const current = activeEngine;
  activeEngine = undefined;
  enginePromise = undefined;
  await current.pauseAndShutdown();
}

export const websiteTrackerNoticeSource: NoticeSource = {
  id: 'website',
  account: () => ACCOUNT_KEY,
  async refresh(_account, force) {
    if (!force) return;
    const engine = await ensureEngine();
    const subs = await engine.listSubscriptions();
    for (const sub of subs) {
      if (sub.scan?.status !== 'running') {
        await engine.requestRefresh(sub.subscriptionId, { trigger: 'manual' });
      }
    }
    saveNotificationRefresh('website', ACCOUNT_KEY, null);
  },
  link(href): NoticeLink | null {
    const subscriptionId =
      typeof href.subscriptionId === 'string' ? href.subscriptionId : undefined;
    return {
      target: { page: 'websiteTracker', subscriptionId },
    };
  },
};
