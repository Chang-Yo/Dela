import { expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  campusRequest: vi.fn(),
  getCampusSession: vi.fn(async () => ({})),
}));

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  session: { fromPartition: vi.fn() },
}));

vi.mock('../../../campus', () => ({
  CampusAuthError: class CampusAuthError extends Error {},
  campusRequest: state.campusRequest,
  getCampusSession: state.getCampusSession,
}));

import { FetchError, createTextCompletionDigestModel, isLoopbackBaseUrl } from '@uni-watch/core';
import { CampusAuthError } from '../../../campus';
import {
  createDelaDigestModel,
  createWebsiteCampusAuthResolver,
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
