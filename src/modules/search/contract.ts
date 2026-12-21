import { z } from 'zod';
import { defineContract } from '@dela-agent/platform/contract';
import type { NavTarget } from '../../app/module';

export const SEARCH_LIMIT = 10;

/** 分组图标：搜索界面自己的图标词表，来源从中挑选，界面因此不必认识各个模块。 */
export type SearchIcon = 'folder' | 'message' | 'mail' | 'file' | 'check' | 'settings' | 'timer';

export interface SearchHit {
  id: string;
  title: string;
  subtitle: string | null;
  target: NavTarget;
}

export interface SearchGroup {
  id: string;
  label: string;
  icon: SearchIcon;
  truncated: boolean;
  hits: SearchHit[];
}

export const searchContract = defineContract('search', {
  query: { input: z.string().trim().max(200), output: z.custom<SearchGroup[]>() },
});
