import { BrowserWindow, session, type Session } from 'electron';
import { join } from 'node:path';
import type {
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
  upsertNotification,
  type NoticeLink,
  type NoticeSource,
} from '../../../modules/notifications';
import { CampusAuthError, campusRequest, getCampusSession } from '../../campus';
import {
  websiteTrackerContract,
  type WebsiteTrackerCard,
  type WebsiteTrackerCardStatus,
} from '../contract';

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
): WebsiteTrackerCard {
  const coverage = (
    status.scan?.coverage && typeof status.scan.coverage === 'object' ? status.scan.coverage : {}
  ) as { errorCode?: unknown; authRequired?: unknown };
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
  };
  const confirmedCount = typeof briefObj.confirmedCount === 'number' ? briefObj.confirmedCount : 0;
  const uncertainCount = typeof briefObj.uncertainCount === 'number' ? briefObj.uncertainCount : 0;
  const briefText =
    typeof briefObj.text === 'string' && briefObj.text.trim()
      ? briefObj.text.trim()
      : typeof briefObj.headline === 'string' && briefObj.headline.trim()
        ? briefObj.headline.trim()
        : `已同步 ${confirmedCount} 条确认公告`;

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
    digest: digest
      ? {
          id: digest.id,
          scanRunId: digest.scanRunId,
          modelId: digest.modelId,
          brief: briefText,
          fullMarkdown: digest.fullMarkdown,
          confirmedCount,
          uncertainCount,
          createdAt: digest.createdAt,
        }
      : null,
  };
}

let enginePromise: Promise<TrackerEngine> | undefined;
let activeEngine: TrackerEngine | undefined;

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
          const card = toWebsiteTrackerCard(status, digest);
          if (card.digest) {
            upsertNotification(
              'website',
              ACCOUNT_KEY,
              `website:${subscriptionId}:${card.digest.id}`,
              URL.parse(card.entryUrl)?.hostname ?? card.entryUrl,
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
      })();
    });
    engine.on('scan.started', () => void broadcastList());
    engine.on('scan.failed', () => void broadcastList());
    engine.on('auth.expired', () => void broadcastList());
    engine.on('consent.required', () => void broadcastList());

    activeEngine = engine;
    return engine;
  })().catch((error) => {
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
      return toWebsiteTrackerCard(status, digest);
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
  return toWebsiteTrackerCard(status, await engine.getActiveDigest(job.subscriptionId));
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
  await engine.start();
}

export async function stopWebsiteTracker(): Promise<void> {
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
