// 功能入口的单一真源：侧栏、折叠后标题栏图标与「自定义导航」浮窗都读这里。
// 隐藏只影响导航，能力仍在。新对话不在列表里、始终显示。
import type { ComponentType } from 'react';
import { LibraryBig } from 'lucide-react';
import type { NavTargets } from '../../module';
import { pages } from '../../views';
import { usePreferences } from '../shell/preferences';

export type NavEntryId = 'sources' | keyof NavTargets;

export const navEntries: Array<{
  id: NavEntryId;
  label: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [{ id: 'sources', label: '资料', icon: LibraryBig }, ...pages.nav];

// 资料与自动化常驻，不进「自定义导航」浮窗。
const fixedNavEntryIds: ReadonlySet<NavEntryId> = new Set(['sources', 'automation']);

export const toggleableNavEntries = navEntries.filter((entry) => !fixedNavEntryIds.has(entry.id));

export function useVisibleNavEntries() {
  const hidden = usePreferences((state) => state.hiddenNavEntries);
  return navEntries.filter((entry) => fixedNavEntryIds.has(entry.id) || !hidden.includes(entry.id));
}
