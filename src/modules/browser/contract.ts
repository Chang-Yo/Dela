// 浏览器契约：网页由界面承载，搜索引擎偏好、浏览数据与网页权限归主进程。
import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';
import type { TabId } from '../../core/protocol/workbench';
import type { KeyEventLike } from '../settings/contract';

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

export const browserContract = defineContract(
  'browser',
  {
    searchEngine: { input: z.undefined(), output: searchEngineSchema },
    setSearchEngine: { input: searchEngineSchema, output: searchEngineSchema },
    clearData: { input: z.undefined(), output: z.void() },
  },
  {
    /** 网页要开新窗口，改为在工作台开新标签。 */
    openPage: z.string(),
    /** 焦点在网页里时，工作台快捷键由主进程截下后转交界面。 */
    shortcut: z.object({ contentsId: z.number(), key: z.custom<KeyEventLike>() }),
  },
);
