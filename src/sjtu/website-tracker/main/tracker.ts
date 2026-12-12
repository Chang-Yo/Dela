import { BrowserWindow, powerMonitor, session, type Session } from 'electron';
import { join } from 'node:path';
import type { AuthSessionResolver, DigestModel, TrackerEngine } from '@uni-watch/core';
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
import { websiteTrackerContract, type WebsiteTrackerCard } from '../contract';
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
      polling: { enabled: true },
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
          const digest = await engine.getActiveDigest(subscriptionId, {
            asOfUtc: new Date().toISOString(),
          });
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
  const asOfUtc = new Date().toISOString();
  const statuses = await engine.listSubscriptions();
  return Promise.all(
    statuses.map(async (status) => {
      const digest = await engine.getActiveDigest(status.subscriptionId, { asOfUtc });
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
  const existing = findExistingSubscriptionByUrl(await engine.listSubscriptions(), input.entryUrl);
  if (existing) {
    const existingDigest = await engine.getActiveDigest(existing.subscriptionId, {
      asOfUtc: new Date().toISOString(),
    });
    const existingMaterials =
      existingDigest && !existingDigest.renderData
        ? await engine.getScanMaterials(existing.subscriptionId, existingDigest.scanRunId)
        : undefined;
    return toWebsiteTrackerCard(existing, existingDigest, existingMaterials);
  }
  const job = await engine.subscribe({
    entryUrl: input.entryUrl,
    preference: input.preference,
  });
  const status = await engine.getSubscriptionStatus(job.subscriptionId);
  if (!status) throw new Error('创建官网订阅失败');
  const cards = await collectCards(engine);
  emit(websiteTrackerContract, 'list', cards);
  const digest = await engine.getActiveDigest(job.subscriptionId, {
    asOfUtc: new Date().toISOString(),
  });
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
  return runAndBroadcast(async (engine) => {
    await engine.updatePreference(input.subscriptionId, input.preference, { applyToCached: true });
    const status = await engine.getSubscriptionStatus(input.subscriptionId);
    if (status?.scan?.status === 'acquired' || status?.scan?.status === 'partial_acquired') {
      await engine.retryDigestGeneration(input.subscriptionId);
    }
  });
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
