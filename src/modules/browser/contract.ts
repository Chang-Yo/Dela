// 浏览器契约：网页由界面承载，搜索引擎偏好、浏览数据与网页权限归主进程。
import { z } from 'zod';
import { chatCommentSchema, type ChatComment } from '../../core/protocol/agent';
import { defineContract } from '../../core/protocol/contract';
import type { TabId } from '../../core/protocol/workbench';
import { proxySchema, type KeyEventLike } from '../settings/contract';

/** 标签带上所属项目，项目移除时才能结束仍在后台的网页；通用工作台记为 general。 */
export function browserTabId(projectId: string | null, pageId: string): TabId {
  return `browser:${projectId ?? 'general'}:${pageId}`;
}

export function browserTabProject(tabId: string): string | null {
  const project = tabId.split(':')[1]!;
  return project === 'general' ? null : project;
}

export const searchEngines = {
  bing: { label: '必应', url: 'https://www.bing.com/search?q=' },
  baidu: { label: '百度', url: 'https://www.baidu.com/s?wd=' },
  google: { label: 'Google', url: 'https://www.google.com/search?q=' },
} as const;

export const searchEngineSchema = z.enum(['bing', 'baidu', 'google']);
export type SearchEngine = z.infer<typeof searchEngineSchema>;
export const searchEngineDefault: SearchEngine = 'bing';

export function browserPageId(tabId: string) {
  return tabId.split(':')[2]!;
}

export function webSource(
  type: 'web-element' | 'web-page',
  tab: string,
  address: string,
  title: string,
) {
  const page = URL.parse(address);
  if (!page || !/^https?:$/.test(page.protocol)) return null;
  const url = page.origin + page.pathname.slice(0, 1024);
  return {
    type,
    tab,
    url,
    title: (!title || title === address ? page.host : title).slice(0, 300),
    capturedAt: new Date().toISOString(),
  } satisfies NonNullable<ChatComment['source']>;
}

const fraction = z.number().min(0).max(1);
export const pageElement = z.object({
  left: fraction,
  top: fraction,
  width: fraction,
  height: fraction,
  text: z.string().max(4001),
});

export const browserLanguages = {
  system: '跟随系统',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  'en-US': 'English',
  'ja-JP': '日本語',
  'ko-KR': '한국어',
  'fr-FR': 'Français',
  'de-DE': 'Deutsch',
} as const;
export const browserLanguageSchema = z.enum(
  Object.keys(browserLanguages) as (keyof typeof browserLanguages)[],
);
export type BrowserLanguage = z.infer<typeof browserLanguageSchema>;

const browserPreferences = z.object({
  openLinksInBrowser: z.boolean(),
  language: browserLanguageSchema,
  downloadFolder: z.string(),
  defaultFolder: z.boolean(),
  acceleration: z.boolean(),
  activeAcceleration: z.boolean(),
});

const browserSite = z.object({
  domain: z.string(),
  hosts: z.array(z.string()),
  persistentCookies: z.int().nonnegative(),
  sessionCookies: z.int().nonnegative(),
  hasStorage: z.boolean(),
  openTabs: z.int().nonnegative(),
});
export type BrowserSite = z.infer<typeof browserSite>;

export interface BrowserDownload {
  id: string;
  name: string;
  received: number;
  total: number;
  state: 'progressing' | 'paused' | 'completed' | 'cancelled' | 'interrupted';
}

const downloads = z.custom<BrowserDownload[]>();

export const webUrlSchema = z.url({ protocol: /^https?$/, normalize: true });

export const browserContract = defineContract(
  'browser',
  {
    syncTab: {
      input: z.object({
        contentsId: z.int().positive(),
        tab: z.uuid(),
        state: z.enum(['visible', 'hidden', 'closed']),
      }),
      output: z.void(),
    },
    inspectElement: {
      input: z.object({
        contentsId: z.int().positive(),
        x: fraction,
        y: fraction,
        select: z.boolean(),
      }),
      output: pageElement.extend({ source: chatCommentSchema.shape.source }).nullable(),
    },
    searchEngine: { input: z.undefined(), output: searchEngineSchema },
    setSearchEngine: { input: searchEngineSchema, output: searchEngineSchema },
    preferences: { input: z.undefined(), output: browserPreferences },
    setOpenLinksInBrowser: { input: z.boolean(), output: z.void() },
    openExternal: { input: webUrlSchema, output: z.void() },
    downloads: { input: z.undefined(), output: downloads },
    downloadAction: {
      input: z.object({ id: z.uuid(), action: z.enum(['pause', 'resume', 'cancel', 'reveal']) }),
      output: z.void(),
    },
    setLanguage: { input: browserLanguageSchema, output: z.void() },
    changeDownloadFolder: { input: z.enum(['choose', 'reset']), output: z.void() },
    setAcceleration: { input: z.boolean(), output: z.void() },
    proxy: { input: z.undefined(), output: proxySchema },
    setProxy: { input: proxySchema, output: proxySchema },
    cacheSize: { input: z.undefined(), output: z.number() },
    clearCache: { input: z.undefined(), output: z.void() },
    sites: { input: z.undefined(), output: z.array(browserSite) },
    clearSite: { input: z.string().min(1).max(255), output: z.void() },
    clearData: { input: z.undefined(), output: z.void() },
  },
  {
    downloads,
    /** 应用链接或网页新窗口在工作台开新标签。 */
    openPage: z.string(),
    /** 焦点在网页里时，工作台快捷键由主进程截下后转交界面。 */
    shortcut: z.object({ contentsId: z.number(), key: z.custom<KeyEventLike>() }),
  },
);
