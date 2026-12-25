import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  campusRequest: vi.fn(),
  getCampusSession: vi.fn(async () => ({})),
}));

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  powerMonitor: { on: vi.fn(), off: vi.fn() },
  session: { fromPartition: vi.fn() },
}));

vi.mock('../../../campus', () => ({
  CampusAuthError: class CampusAuthError extends Error {},
  campusRequest: state.campusRequest,
  getCampusSession: state.getCampusSession,
}));

import {
  FetchError,
  createTextCompletionDigestModel,
  createTrackerEngine,
  isAllowedWeChatAuthTarget,
  isLoopbackBaseUrl,
  isWeChatArticleUrl,
  isWeChatVerificationHtml,
  normalizePollingPolicy,
  sanitizeWeChatArticleUrl,
} from '@uni-watch/core';
import { bindElectronPowerMonitor, type ElectronPowerMonitorLike } from '@uni-watch/core/electron';
import { CampusAuthError } from '../../../campus';
import {
  createDelaDigestModel,
  createWebsiteCampusAuthResolver,
  findExistingSubscriptionByUrl,
  normalizeEntryUrl,
  toWebsiteTrackerCard,
  websiteTrackerNoticeSource,
} from '../tracker';

it('campus auth resolver enforces allowlist and maps CampusAuthError to auth_required', async () => {
  const resolver = createWebsiteCampusAuthResolver(FetchError, ['my.sjtu.edu.cn']);
  expect(resolver.match(new URL('https://my.sjtu.edu.cn/notices'))).toBe(true);
  expect(resolver.match(new URL('https://evil-sjtu.edu.cn/notices'))).toBe(false);

  state.campusRequest.mockRejectedValueOnce(new CampusAuthError('expired'));
  await expect(
    resolver.fetchWithSession({
      url: new URL('https://my.sjtu.edu.cn/notices'),
      headers: {},
      signal: new AbortController().signal,
    }),
  ).rejects.toMatchObject({ code: 'auth_required' });
});

it('digest model adapter falls back to undefined when unconfigured and detects loopback vs cloud', async () => {
  const core = { createTextCompletionDigestModel, isLoopbackBaseUrl };

  expect(createDelaDigestModel(core, () => [])).toBeUndefined();

  const localModel = createDelaDigestModel(
    core,
    () => [
      {
        id: 'ollama',
        name: 'Ollama',
        baseUrl: 'http://127.0.0.1:11434/v1',
        apiKey: 'local',
        models: ['qwen2.5:7b'],
        piProvider: null,
        enabled: true,
      },
    ],
    async () =>
      '```json\n{"items":[{"id":"M1","decision":"included","summary":"ok","focus":false}]}\n```',
  );
  expect(localModel?.isExternalCloud).toBe(false);
  const parsed = await localModel!.generate({
    instructions: 'test',
    preference: '',
    window: { start: '2026-11-26', end: '2026-11-28' },
    items: [],
  });
  expect(parsed).toEqual({
    items: [{ id: 'M1', decision: 'included', summary: 'ok', focus: false }],
  });

  const cloudModel = createDelaDigestModel(core, () => [
    {
      id: 'deepseek',
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test',
      models: ['deepseek-chat'],
      piProvider: null,
      enabled: true,
    },
  ]);
  expect(cloudModel?.isExternalCloud).toBe(true);
});

it('projects TrackerStatus into WebsiteTrackerCard and resolves notice link', () => {
  const card = toWebsiteTrackerCard(
    {
      subscriptionId: 'sub-1',
      entryUrl: 'https://www.whu.edu.cn/tzgg.htm',
      siteTimezone: 'Asia/Shanghai',
      signalLevel: 'all',
      preferenceVersionId: 'pref-1',
      activeDigestId: 'dig-1',
      externalLlmConsentAt: null,
      scan: {
        id: 'scan-1',
        status: 'acquired',
        anchorUtc: '2026-11-28T00:00:00Z',
        finishedAt: '2026-11-28T00:01:00Z',
        coverage: {},
      },
      latestDigest: {
        id: 'dig-1',
        status: 'ready',
        preferenceVersionId: 'pref-1',
        errorCode: null,
      },
    },
    {
      id: 'dig-1',
      subscriptionId: 'sub-1',
      scanRunId: 'scan-1',
      preferenceVersionId: 'pref-1',
      modelId: 'deepseek:deepseek-chat',
      brief: { headline: '1 条最新通知', confirmedCount: 1, uncertainCount: 0 },
      fullMarkdown: '# 通知摘要',
      citedMessageIds: ['m1'],
      createdAt: '2026-11-28T00:01:00Z',
    },
  );
  expect(card.status).toBe('synced');
  expect(card.digest?.brief).toBe('1 条最新通知');
  expect(websiteTrackerNoticeSource.link({ subscriptionId: 'sub-1' }, 'n-1')).toEqual({
    target: { page: 'websiteTracker', subscriptionId: 'sub-1' },
  });
});

it('projects renderData into structured posts, archivePosts, groups, and coverageGaps', () => {
  const card = toWebsiteTrackerCard(
    {
      subscriptionId: 'sub-2',
      entryUrl: 'https://life.sjtu.edu.cn/',
      siteTimezone: 'Asia/Shanghai',
      signalLevel: 'all',
      preferenceVersionId: 'pref-1',
      activeDigestId: 'dig-2',
      externalLlmConsentAt: null,
      scan: {
        id: 'scan-2',
        status: 'partial_acquired',
        anchorUtc: '2026-11-28T00:00:00Z',
        finishedAt: '2026-11-28T00:01:00Z',
        coverage: {},
      },
      latestDigest: {
        id: 'dig-2',
        status: 'ready',
        preferenceVersionId: 'pref-1',
        errorCode: null,
      },
    },
    {
      id: 'dig-2',
      subscriptionId: 'sub-2',
      scanRunId: 'scan-2',
      preferenceVersionId: 'pref-1',
      modelId: 'deterministic',
      brief: {
        text: '近 7 天共 2 条近期更新。',
        confirmedCount: 1,
        uncertainCount: 0,
        newCount: 1,
        updatedCount: 1,
      },
      fullMarkdown: '# life.sjtu.edu.cn · 近期摘要',
      citedMessageIds: ['M1', 'M2'],
      createdAt: '2026-11-28T00:01:00Z',
      renderData: {
        entryUrl: 'https://life.sjtu.edu.cn/',
        window: { start: '2026-11-26', end: '2026-11-28' },
        coverage: {
          failedTasks: [
            {
              url: 'https://life.sjtu.edu.cn/wechat/1',
              label: '微信跳转',
              reason: 'verification_required',
            },
            {
              url: 'https://life.sjtu.edu.cn/missing',
              label: '留学生招生',
              reason: 'http_404',
              httpStatus: 404,
            },
          ],
        },
        groups: [{ title: '学术动态', summary: '近期沙龙活动汇总。', itemIds: ['M1', 'M2'] }],
        materials: [
          {
            id: 'M1',
            title: '研究生奖学金公示',
            publishedAt: '2026-11-27',
            effectiveAt: '2026-11-27',
            originalUrl: 'https://life.sjtu.edu.cn/news/1',
            attachmentUrls: ['https://life.sjtu.edu.cn/files/list.pdf'],
            contentScope: 'full_body',
            isNew: true,
            changes: [{ kind: 'deadline', before: '11-28', after: '11-30' }],
            archiveOnly: false,
            decision: { decision: 'included', summary: '公示硕士奖学金名单。', focus: true },
          },
          {
            id: 'M2',
            title: '微信公众号学术讲座',
            publishedAt: '2026-11-26',
            effectiveAt: '2026-11-26',
            originalUrl: 'https://life.sjtu.edu.cn/wechat/1',
            attachmentUrls: [],
            contentScope: 'title_only',
            isNew: false,
            changes: [],
            archiveOnly: false,
            decision: { decision: 'included', summary: '', focus: false },
          },
          {
            id: 'M3',
            title: '两周前旧公告',
            publishedAt: '2026-11-18',
            effectiveAt: '2026-11-18',
            originalUrl: 'https://life.sjtu.edu.cn/news/old',
            attachmentUrls: [],
            contentScope: 'full_body',
            isNew: false,
            changes: [],
            archiveOnly: true,
            decision: { decision: 'included', summary: '', focus: false },
          },
        ],
      },
    },
  );

  expect(card.digest?.newCount).toBe(1);
  expect(card.digest?.updatedCount).toBe(1);
  expect(card.digest?.groups).toHaveLength(1);
  expect(card.digest?.coverageGaps).toEqual([
    {
      label: '留学生招生',
      reason: 'HTTP 404',
      url: 'https://life.sjtu.edu.cn/missing',
    },
  ]);
  expect(card.digest?.posts).toMatchObject([
    {
      id: 'M1',
      host: 'life.sjtu.edu.cn',
      focus: true,
      isNew: true,
      changes: [{ kind: 'deadline', before: '11-28', after: '11-30' }],
      attachmentUrls: ['https://life.sjtu.edu.cn/files/list.pdf'],
    },
    {
      id: 'M2',
      host: 'life.sjtu.edu.cn',
      wechatAuthRequired: true,
    },
  ]);
  expect(card.digest?.archivePosts).toMatchObject([
    { id: 'M3', title: '两周前旧公告', archiveOnly: true },
  ]);
});

it('falls back to brief items and scanMaterials when renderData is absent', () => {
  const card = toWebsiteTrackerCard(
    {
      subscriptionId: 'sub-3',
      entryUrl: 'https://me.sjtu.edu.cn/',
      siteTimezone: 'Asia/Shanghai',
      signalLevel: 'all',
      preferenceVersionId: 'pref-1',
      activeDigestId: 'dig-3',
      externalLlmConsentAt: null,
      scan: {
        id: 'scan-3',
        status: 'acquired',
        anchorUtc: '2026-11-28T00:00:00Z',
        finishedAt: '2026-11-28T00:01:00Z',
        coverage: {},
      },
      latestDigest: {
        id: 'dig-3',
        status: 'ready',
        preferenceVersionId: 'pref-1',
        errorCode: null,
      },
    },
    {
      id: 'dig-3',
      subscriptionId: 'sub-3',
      scanRunId: 'scan-3',
      preferenceVersionId: 'pref-1',
      modelId: 'deterministic',
      brief: {
        text: '近 3 天共 1 条已确认消息。',
        confirmedCount: 1,
        uncertainCount: 0,
        items: [
          {
            id: 'M1',
            title: '机械工程学院学术报告',
            summary: '11月29日下午举行。',
            contentScope: 'full_body',
            fullReference: '#m1',
          },
        ],
      },
      fullMarkdown: '# 摘要',
      citedMessageIds: ['M1'],
      createdAt: '2026-11-28T00:01:00Z',
    },
    {
      scanRunId: 'scan-3',
      status: 'acquired',
      finishedAt: '2026-11-28T00:01:00Z',
      window: { start: '2026-11-26', end: '2026-11-28' },
      coverage: {},
      materials: [
        {
          key: 'n1',
          originalUrl: 'https://me.sjtu.edu.cn/news/1',
          payload: {
            title: '机械工程学院学术报告',
            publishedAt: '2026-11-28',
            bodyText: '正文',
            contentScope: 'full_body',
            attachmentUrls: [],
            isNew: true,
            changes: [],
          },
        },
      ],
    },
  );

  expect(card.digest?.posts).toMatchObject([
    {
      id: 'M1',
      host: 'me.sjtu.edu.cn',
      title: '机械工程学院学术报告',
      summary: '11月29日下午举行。',
      publishedAt: '2026-11-28',
      originalUrl: 'https://me.sjtu.edu.cn/news/1',
      isNew: true,
    },
  ]);
});

it('exposes 0.3.1 polling policy defaults and binds/unbinds Electron powerMonitor hooks', () => {
  const defaults = normalizePollingPolicy();
  expect(defaults).toMatchObject({
    enabled: false,
    intervalMs: 30 * 60 * 1000,
    minIntervalMs: 5 * 60 * 1000,
    maxBackoffMs: 6 * 60 * 60 * 1000,
  });
  expect(normalizePollingPolicy({ intervalMs: 60_000 }).intervalMs).toBe(5 * 60 * 1000);

  const listeners: Record<'suspend' | 'resume', Array<() => void>> = {
    suspend: [],
    resume: [],
  };
  const monitor: ElectronPowerMonitorLike = {
    on(event, fn) {
      listeners[event].push(fn);
    },
    off(event, fn) {
      listeners[event] = listeners[event].filter((item) => item !== fn);
    },
  };
  let suspends = 0;
  let resumes = 0;
  const unbind = bindElectronPowerMonitor(monitor, {
    notifyPowerSuspend() {
      suspends += 1;
    },
    notifyPowerResume() {
      resumes += 1;
    },
  });

  listeners.suspend[0]?.();
  listeners.resume[0]?.();
  expect(suspends).toBe(1);
  expect(resumes).toBe(1);

  unbind();
  unbind();
  expect(listeners.suspend).toHaveLength(0);
  expect(listeners.resume).toHaveLength(0);
});

it('keeps campus auth isolated from mp.weixin.qq.com and exposes 0.4.0 WeChat guards', () => {
  const resolver = createWebsiteCampusAuthResolver(FetchError, [
    'my.sjtu.edu.cn',
    'i.sjtu.edu.cn',
    'oc.sjtu.edu.cn',
  ]);
  expect(resolver.match(new URL('https://mp.weixin.qq.com/s/AbCdEf123456'))).toBe(false);

  expect(isWeChatArticleUrl('https://mp.weixin.qq.com/s/AbCdEf123456')).toBe(true);
  expect(isAllowedWeChatAuthTarget(new URL('https://mp.weixin.qq.com/s/AbCdEf123456'))).toBe(true);
  expect(
    isAllowedWeChatAuthTarget(new URL('https://mp.weixin.qq.com/mp/profile_ext?action=home')),
  ).toBe(false);
  expect(
    sanitizeWeChatArticleUrl(
      'https://mp.weixin.qq.com/s/AbCdEf123456?chksm=secret&pass_ticket=tok&mid=123#wechat_redirect',
    ),
  ).toBe('https://mp.weixin.qq.com/s/AbCdEf123456?mid=123');
  expect(
    isWeChatVerificationHtml(
      'https://mp.weixin.qq.com/s/AbCdEf123456',
      '<html><body><div class="weui-msg">环境异常，请完成安全验证</div></body></html>',
    ),
  ).toBe(true);
  expect(
    isWeChatVerificationHtml(
      'https://mp.weixin.qq.com/s/AbCdEf123456',
      '<html><body><div id="js_content">关于选课环境异常的说明</div></body></html>',
    ),
  ).toBe(false);
});

it('normalizes entry URLs and matches existing subscriptions without hash duplication', () => {
  expect(normalizeEntryUrl('  https://www.sjtu.edu.cn/tg/index.html#main  ')).toBe(
    'https://www.sjtu.edu.cn/tg/index.html',
  );
  const subs = [
    { subscriptionId: 'sub-1', entryUrl: 'https://www.sjtu.edu.cn/tg/index.html' },
    { subscriptionId: 'sub-2', entryUrl: 'https://jwc.sjtu.edu.cn/' },
  ];
  expect(findExistingSubscriptionByUrl(subs, 'https://www.sjtu.edu.cn/tg/index.html#top')).toEqual(
    subs[0],
  );
  expect(findExistingSubscriptionByUrl(subs, 'https://jwc.sjtu.edu.cn')).toEqual(subs[1]);
  expect(findExistingSubscriptionByUrl(subs, 'https://seiee.sjtu.edu.cn/')).toBeUndefined();
});

it('projects 0.6.0 signalLevel and deliveryPolicy and supports zero-LLM topic alerts, suppressions, and D4-safe feed export', async () => {
  const card = toWebsiteTrackerCard(
    {
      subscriptionId: 'sub-060',
      entryUrl: 'https://jwc.sjtu.edu.cn/',
      siteTimezone: 'Asia/Shanghai',
      signalLevel: 'actionable_only',
      preferenceVersionId: 'pref-1',
      activeDigestId: null,
      externalLlmConsentAt: null,
      scan: null,
      latestDigest: null,
    },
    undefined,
    undefined,
    { mode: 'daily_digest', hourLocal: 9, weekday: 1 },
  );
  expect(card.signalLevel).toBe('actionable_only');
  expect(card.deliveryPolicy).toEqual({ mode: 'daily_digest', hourLocal: 9, weekday: 1 });

  const dir = mkdtempSync(join(tmpdir(), 'dela-uniwatch-060-'));
  const engine = createTrackerEngine({
    dbPath: join(dir, 'tracker.sqlite'),
    parseWorkerMode: 'inline',
  });
  try {
    await engine.start();

    const topic = await engine.createTopicAlert({
      name: '奖学金追踪',
      queryText: '奖学金 OR 资助 -体育',
      signalLevel: 'actionable_only',
      deliveryMode: 'daily_digest',
      deliveryHourLocal: 9,
    });
    expect((await engine.listTopicAlerts()).map((item) => item.id)).toEqual([topic.id]);
    expect(await engine.previewTopicAlert(topic.queryText)).toEqual([]);

    const rule = await engine.addSuppressionRule({
      kind: 'title_keyword',
      pattern: '食堂菜单',
      sourceAccessLevel: null,
    });
    expect((await engine.listSuppressionRules()).map((item) => item.id)).toEqual([rule.id]);
    expect(await engine.removeSuppressionRule(rule.id)).toBe(true);
    expect(await engine.listSuppressionRules()).toEqual([]);

    const atom = await engine.exportCombinedFeed('atom', { includeAuthenticated: false });
    expect(typeof atom).toBe('string');
    expect(atom).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');

    const jsonFeed = await engine.exportCombinedFeed('jsonfeed', {
      includeAuthenticated: false,
    });
    expect(typeof jsonFeed).toBe('object');
    if (typeof jsonFeed === 'object') {
      expect(jsonFeed.version).toBe('https://jsonfeed.org/version/1.1');
      expect(jsonFeed.items).toEqual([]);
    }
  } finally {
    await engine.pauseAndShutdown();
    rmSync(dir, { recursive: true, force: true });
  }
});
