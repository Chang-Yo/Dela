import { BrowserWindow, powerMonitor, session, type Session } from 'electron';
import { join } from 'node:path';
import type {
  AuthSessionResolver,
  ChannelPolicy,
  DeliveryMode,
  DigestModel,
  SignalLevel,
  SuppressionRuleKind,
  TrackerEngine,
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
  type WebsiteTrackerChannelInfo,
  type WebsiteTrackerFeedExportResult,
  type WebsiteTrackerPreferencePreview,
  type WebsiteTrackerSuppressionRule,
  type WebsiteTrackerTopicAlert,
  type WebsiteTrackerTopicMatch,
} from '../contract';
import { hostOf, toWebsiteTrackerCard } from './card-projection';

export { toWebsiteTrackerCard } from './card-projection';

type CoreModule = typeof import('@uni-watch/core');
type ElectronModule = typeof import('@uni-watch/core/electron');

const DEFAULT_CAMPUS_DOMAINS = ['my.sjtu.edu.cn', 'i.sjtu.edu.cn', 'oc.sjtu.edu.cn'] as const;
const DEFAULT_LOGIN_ERROR = '校园登录会话已失效，请重新登录后再试';
const ACCOUNT_KEY = 'local';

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

export function normalizeEntryUrl(raw: string): string {
  const trimmed = raw.trim();
  try {
    const parsed = new URL(trimmed);
    parsed.hash = '';
    return parsed.href;
  } catch {
    return trimmed;
  }
}

export function findExistingSubscriptionByUrl<T extends { readonly entryUrl: string }>(
  statuses: readonly T[],
  entryUrl: string,
): T | undefined {
  const target = normalizeEntryUrl(entryUrl);
  return statuses.find((status) => normalizeEntryUrl(status.entryUrl) === target);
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

function summarizeAlertCounts(event: {
  newCount: number;
  updatedCount: number;
  focusCount: number;
}): string {
  const parts: string[] = [];
  if (event.newCount > 0) parts.push(`${event.newCount} 条新公告`);
  if (event.updatedCount > 0) parts.push(`${event.updatedCount} 条变更`);
  if (event.focusCount > 0) parts.push(`${event.focusCount} 条重点关注`);
  return parts.length > 0 ? parts.join(' · ') : '官网公告有新动态';
}

function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.slice(0, 64) || 'feed';
}

function countAtomEntries(xml: string): number {
  return (xml.match(/<entry(?:\s|>)/g) ?? []).length;
}

const DELIVERY_FLUSH_INTERVAL_MS = 15 * 60 * 1000;

let enginePromise: Promise<TrackerEngine> | undefined;
let activeEngine: TrackerEngine | undefined;
let unbindPowerMonitor: (() => void) | undefined;
let deliveryFlushTimer: ReturnType<typeof setInterval> | undefined;
let stopRequested = false;

function clearLifecycleHandles(): void {
  if (deliveryFlushTimer) {
    clearInterval(deliveryFlushTimer);
    deliveryFlushTimer = undefined;
  }
  unbindPowerMonitor?.();
  unbindPowerMonitor = undefined;
}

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
      polling: { enabled: true },
      network: { allowFakeIpProxy: true },
      onListenerError: (event, error) => {
        console.error('Website tracker listener failed', event, error);
      },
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
        try {
          const status = await engine.getSubscriptionStatus(subscriptionId);
          if (status) {
            const [digest, deliveryPolicy] = await Promise.all([
              engine.getActiveDigest(subscriptionId, { asOfUtc: new Date().toISOString() }),
              engine.getDeliveryPolicy(subscriptionId),
            ]);
            const scanMaterials =
              digest && !digest.renderData
                ? await engine.getScanMaterials(subscriptionId, digest.scanRunId)
                : undefined;
            const card = toWebsiteTrackerCard(status, digest, scanMaterials, deliveryPolicy);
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
            }
          }
          await broadcastList();
        } catch (error) {
          if (activeEngine === engine) {
            console.error('Website tracker digest.updated handler failed', error);
          }
        }
      })();
    });

    engine.on('alert.triggered', (event) => {
      void (async () => {
        try {
          if (event.kind === 'topic') {
            const topic = event.topicAlertId
              ? await engine.getTopicAlert(event.topicAlertId)
              : undefined;
            const topicName = topic?.name ?? '主题追踪';
            const description = summarizeAlertCounts(event);
            const primarySubId = event.subscriptionIds[0] ?? event.topicAlertId ?? 'topic';
            const noticeId = `website-topic:${event.topicAlertId ?? 'all'}:${event.createdAt}`;
            upsertNotification(
              'website',
              ACCOUNT_KEY,
              noticeId,
              `主题：${topicName}`,
              description,
              event.createdAt,
              { subscriptionId: event.subscriptionIds[0] },
              'message',
              Math.max(1, event.newCount),
            );
            publishNotificationState();
            systemNotifyItem(
              {
                id: noticeId,
                source: 'website',
                title: `主题「${topicName}」有新匹配`,
                href: { subscriptionId: event.subscriptionIds[0] },
              },
              description,
            );
            emit(websiteTrackerContract, 'alert', {
              kind: 'topic',
              subscriptionId: primarySubId,
              topicAlertId: event.topicAlertId,
              host: topicName,
              title: `主题「${topicName}」有新匹配`,
              description,
            });
            return;
          }

          const primarySubId = event.subscriptionIds[0];
          const status = primarySubId
            ? await engine.getSubscriptionStatus(primarySubId)
            : undefined;
          const host = status ? hostOf(status.entryUrl) : '官网汇总';
          const title = event.kind === 'combined' ? '多站点官网汇总更新' : `${host} 有新公告`;
          const description = summarizeAlertCounts(event);
          const noticeId = `website-alert:${primarySubId ?? 'combined'}:${event.digestId ?? event.createdAt}`;
          systemNotifyItem(
            {
              id: noticeId,
              source: 'website',
              title,
              href: { subscriptionId: primarySubId },
            },
            description,
          );
          emit(websiteTrackerContract, 'alert', {
            kind: 'updates',
            subscriptionId: primarySubId ?? 'combined',
            host,
            title,
            description,
          });
        } catch (error) {
          if (activeEngine === engine) {
            console.error('Website tracker alert.triggered handler failed', error);
          }
        }
      })();
    });

    engine.on('scan.started', () => void broadcastList());
    engine.on('scan.completed', () => void broadcastList());
    engine.on('scan.failed', () => void broadcastList());
    engine.on('auth.expired', ({ subscriptionId }) => {
      void (async () => {
        try {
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
        } catch (error) {
          if (activeEngine === engine) {
            console.error('Website tracker auth.expired handler failed', error);
          }
        }
      })();
    });
    engine.on('consent.required', ({ subscriptionId }) => {
      void (async () => {
        try {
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
        } catch (error) {
          if (activeEngine === engine) {
            console.error('Website tracker consent.required handler failed', error);
          }
        }
      })();
    });

    unbindPowerMonitor?.();
    unbindPowerMonitor = electronRendererMod.bindElectronPowerMonitor(powerMonitor, engine);
    activeEngine = engine;
    return engine;
  })().catch((error) => {
    clearLifecycleHandles();
    enginePromise = undefined;
    throw error;
  });
  return enginePromise;
}

async function buildCardForStatus(
  engine: TrackerEngine,
  status: NonNullable<Awaited<ReturnType<TrackerEngine['getSubscriptionStatus']>>>,
  asOfUtc: string,
): Promise<WebsiteTrackerCard> {
  const [digest, deliveryPolicy] = await Promise.all([
    engine.getActiveDigest(status.subscriptionId, { asOfUtc }),
    engine.getDeliveryPolicy(status.subscriptionId),
  ]);
  const scanMaterials =
    digest && !digest.renderData
      ? await engine.getScanMaterials(status.subscriptionId, digest.scanRunId)
      : undefined;
  return toWebsiteTrackerCard(status, digest, scanMaterials, deliveryPolicy);
}

async function collectCards(engine: TrackerEngine): Promise<readonly WebsiteTrackerCard[]> {
  const asOfUtc = new Date().toISOString();
  const statuses = await engine.listSubscriptions();
  return Promise.all(statuses.map((status) => buildCardForStatus(engine, status, asOfUtc)));
}

export async function listWebsiteCards(): Promise<readonly WebsiteTrackerCard[]> {
  const engine = await ensureEngine();
  return collectCards(engine);
}

export async function addWebsiteSite(input: {
  entryUrl: string;
  preference?: string;
  signalLevel?: SignalLevel;
}): Promise<WebsiteTrackerCard> {
  const engine = await ensureEngine();
  const asOfUtc = new Date().toISOString();
  const existing = findExistingSubscriptionByUrl(await engine.listSubscriptions(), input.entryUrl);
  if (existing) {
    return buildCardForStatus(engine, existing, asOfUtc);
  }
  const job = await engine.subscribe({
    entryUrl: input.entryUrl,
    preference: input.preference,
    signalLevel: input.signalLevel,
    dedupeExisting: true,
  });
  const status = await engine.getSubscriptionStatus(job.subscriptionId);
  if (!status) throw new Error('创建官网订阅失败');
  const cards = await collectCards(engine);
  emit(websiteTrackerContract, 'list', cards);
  return buildCardForStatus(engine, status, asOfUtc);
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
  return runAndBroadcast(async (engine) => {
    await engine.updatePreference(input.subscriptionId, input.preference, { applyToCached: true });
    const status = await engine.getSubscriptionStatus(input.subscriptionId);
    if (status?.scan?.status === 'acquired' || status?.scan?.status === 'partial_acquired') {
      await engine.retryDigestGeneration(input.subscriptionId);
    }
  });
}

export function removeWebsiteSite(subscriptionId: string): Promise<readonly WebsiteTrackerCard[]> {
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

export function setWebsiteSignalLevel(input: {
  subscriptionId: string;
  signalLevel: SignalLevel;
}): Promise<readonly WebsiteTrackerCard[]> {
  return runAndBroadcast((engine) =>
    engine.setSignalLevel(input.subscriptionId, input.signalLevel),
  );
}

export function configureWebsiteDelivery(input: {
  subscriptionId: string;
  mode: DeliveryMode;
  hourLocal?: number;
  weekday?: number;
}): Promise<readonly WebsiteTrackerCard[]> {
  return runAndBroadcast((engine) =>
    engine.configureDelivery(input.subscriptionId, {
      mode: input.mode,
      hourLocal: input.hourLocal,
      weekday: input.weekday,
    }),
  );
}

export async function listWebsiteChannels(
  subscriptionId: string,
): Promise<readonly WebsiteTrackerChannelInfo[]> {
  const engine = await ensureEngine();
  return engine.listChannels(subscriptionId);
}

export async function setWebsiteChannelPolicy(input: {
  subscriptionId: string;
  channelUrl: string;
  policy: ChannelPolicy;
}): Promise<readonly WebsiteTrackerChannelInfo[]> {
  const engine = await ensureEngine();
  await engine.setChannelPolicy(input.subscriptionId, input.channelUrl, input.policy);
  return engine.listChannels(input.subscriptionId);
}

export async function previewWebsitePreference(input: {
  subscriptionId: string;
  candidatePreference: string;
  signalLevel?: SignalLevel;
}): Promise<WebsiteTrackerPreferencePreview> {
  const engine = await ensureEngine();
  return engine.previewPreference(input.subscriptionId, input.candidatePreference, {
    signalLevel: input.signalLevel,
    asOfUtc: new Date().toISOString(),
  });
}

export async function listWebsiteSuppressions(
  subscriptionId?: string,
): Promise<readonly WebsiteTrackerSuppressionRule[]> {
  const engine = await ensureEngine();
  return engine.listSuppressionRules(subscriptionId);
}

export async function addWebsiteSuppression(input: {
  subscriptionId?: string | null;
  kind: SuppressionRuleKind;
  pattern: string;
  reason?: string;
}): Promise<readonly WebsiteTrackerSuppressionRule[]> {
  const engine = await ensureEngine();
  await engine.addSuppressionRule({
    subscriptionId: input.subscriptionId ?? null,
    kind: input.kind,
    pattern: input.pattern,
    reason: input.reason,
    sourceAccessLevel: input.kind === 'message_id' ? undefined : null,
  });
  return engine.listSuppressionRules(input.subscriptionId ?? undefined);
}

export async function removeWebsiteSuppression(
  ruleId: string,
): Promise<readonly WebsiteTrackerSuppressionRule[]> {
  const engine = await ensureEngine();
  await engine.removeSuppressionRule(ruleId);
  return engine.listSuppressionRules();
}

export function dismissWebsitePost(input: {
  subscriptionId: string;
  originalUrl: string;
  title?: string;
}): Promise<readonly WebsiteTrackerCard[]> {
  return runAndBroadcast(async (engine) => {
    await engine.addSuppressionRule({
      subscriptionId: input.subscriptionId,
      kind: 'url_pattern',
      pattern: input.originalUrl,
      reason: input.title ? `已忽略：${input.title.slice(0, 120)}` : '已忽略',
      // 保留空访问级别，防止受限 URL 被当作负例发送到未授权的云端模型。
      sourceAccessLevel: null,
    });
    const status = await engine.getSubscriptionStatus(input.subscriptionId);
    if (status?.scan?.status === 'acquired' || status?.scan?.status === 'partial_acquired') {
      await engine.retryDigestGeneration(input.subscriptionId);
    }
  });
}

export async function listWebsiteTopicAlerts(): Promise<readonly WebsiteTrackerTopicAlert[]> {
  const engine = await ensureEngine();
  return engine.listTopicAlerts();
}

export async function createWebsiteTopicAlert(input: {
  name: string;
  queryText: string;
  subscriptionIds?: readonly string[] | null;
  signalLevel?: SignalLevel;
  deliveryMode?: DeliveryMode;
  deliveryHourLocal?: number;
  deliveryWeekday?: number;
  enabled?: boolean;
}): Promise<readonly WebsiteTrackerTopicAlert[]> {
  const engine = await ensureEngine();
  const created = await engine.createTopicAlert(input);
  await engine.evaluateTopicAlerts({ topicAlertId: created.id, includeAuthenticated: false });
  return engine.listTopicAlerts();
}

export async function updateWebsiteTopicAlert(input: {
  id: string;
  name?: string;
  queryText?: string;
  subscriptionIds?: readonly string[] | null;
  signalLevel?: SignalLevel;
  deliveryMode?: DeliveryMode;
  deliveryHourLocal?: number;
  deliveryWeekday?: number;
  enabled?: boolean;
}): Promise<readonly WebsiteTrackerTopicAlert[]> {
  const engine = await ensureEngine();
  const { id, ...patch } = input;
  await engine.updateTopicAlert(id, patch);
  await engine.evaluateTopicAlerts({ topicAlertId: id, includeAuthenticated: false });
  return engine.listTopicAlerts();
}

export async function deleteWebsiteTopicAlert(
  topicAlertId: string,
): Promise<readonly WebsiteTrackerTopicAlert[]> {
  const engine = await ensureEngine();
  await engine.deleteTopicAlert(topicAlertId);
  return engine.listTopicAlerts();
}

export async function listWebsiteTopicMatches(input: {
  topicAlertId: string;
  limit?: number;
}): Promise<readonly WebsiteTrackerTopicMatch[]> {
  const engine = await ensureEngine();
  return engine.listTopicAlertMatches(input.topicAlertId, {
    limit: input.limit,
    includeAuthenticated: false,
  });
}

export async function previewWebsiteTopicAlert(input: {
  queryText: string;
  subscriptionIds?: readonly string[];
  signalLevel?: SignalLevel;
  limit?: number;
}): Promise<readonly WebsiteTrackerTopicMatch[]> {
  const engine = await ensureEngine();
  return engine.previewTopicAlert(input.queryText, {
    subscriptionIds: input.subscriptionIds,
    signalLevel: input.signalLevel,
    limit: input.limit,
    includeAuthenticated: false,
  });
}

export async function exportWebsiteFeed(input: {
  scope: 'combined' | 'subscription' | 'topic';
  format: 'atom' | 'jsonfeed';
  subscriptionId?: string;
  topicAlertId?: string;
}): Promise<WebsiteTrackerFeedExportResult> {
  const engine = await ensureEngine();
  const options = { includeAuthenticated: false as const };
  let raw: string | { readonly items: readonly unknown[] };
  let baseName: string;

  if (input.scope === 'subscription') {
    if (!input.subscriptionId) throw new Error('请选择要导出的站点订阅');
    const status = await engine.getSubscriptionStatus(input.subscriptionId);
    baseName = status ? `dela-${hostOf(status.entryUrl)}` : 'dela-site';
    raw = await engine.exportSubscriptionFeed(input.subscriptionId, input.format, options);
  } else if (input.scope === 'topic') {
    if (!input.topicAlertId) throw new Error('请选择要导出的主题追踪');
    const topic = await engine.getTopicAlert(input.topicAlertId);
    baseName = topic ? `dela-topic-${topic.name}` : 'dela-topic';
    raw = await engine.exportTopicAlertFeed(input.topicAlertId, input.format, options);
  } else {
    baseName = 'dela-university-notices';
    raw = await engine.exportCombinedFeed(input.format, options);
  }

  if (input.format === 'atom') {
    const content = typeof raw === 'string' ? raw : '';
    return {
      format: 'atom',
      filename: `${sanitizeFilename(baseName)}.atom.xml`,
      mimeType: 'application/atom+xml;charset=utf-8',
      content,
      itemCount: countAtomEntries(content),
    };
  }

  const doc = typeof raw === 'string' ? { items: [] } : raw;
  return {
    format: 'jsonfeed',
    filename: `${sanitizeFilename(baseName)}.feed.json`,
    mimeType: 'application/feed+json;charset=utf-8',
    content: JSON.stringify(doc, null, 2),
    itemCount: doc.items.length,
  };
}

export async function startWebsiteTracker(): Promise<void> {
  stopRequested = false;
  const engine = await ensureEngine();
  if (stopRequested) return;
  await engine.start();
  if (stopRequested || activeEngine !== engine) return;
  void engine.flushDueDeliveries().catch(() => {
    // Ignore transient delivery errors during startup.
  });
  if (deliveryFlushTimer) clearInterval(deliveryFlushTimer);
  deliveryFlushTimer = setInterval(() => {
    void activeEngine?.flushDueDeliveries().catch((error: unknown) => {
      console.error('Website tracker scheduled delivery flush failed', error);
    });
  }, DELIVERY_FLUSH_INTERVAL_MS);
}

export async function stopWebsiteTracker(): Promise<void> {
  stopRequested = true;
  clearLifecycleHandles();
  const current = activeEngine;
  const pending = !current ? enginePromise : undefined;
  activeEngine = undefined;
  enginePromise = undefined;
  const target = current ?? (pending ? await pending.catch(() => undefined) : undefined);
  if (!target) return;
  await target.pauseAndShutdown();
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
        try {
          await engine.requestRefresh(sub.subscriptionId, { trigger: 'manual' });
        } catch {
          // Skip already-running or transiently failing site so other sites still refresh.
        }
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
