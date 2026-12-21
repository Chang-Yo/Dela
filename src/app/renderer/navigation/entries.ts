import { Blocks, LibraryBig } from 'lucide-react';
import { pages } from '../../views';
import { useApps } from '../../../modules/apps/view';
import { usePreferences } from '../shell/preferences';

export const sourcesEntry = { id: 'sources', label: '资料', icon: LibraryBig } as const;
export function useNavigationEntries() {
  const { data: apps } = useApps();
  const hidden = usePreferences((s) => s.hiddenNavEntries);
  const pinned = usePreferences((s) => s.pinnedApps);
  const builtin = pages.nav.map((entry) => ({ ...entry, visible: !hidden.includes(entry.id) }));
  const external = (apps ?? []).flatMap((app) => {
    if (!app.enabled || !app.primary) return [];
    return [
      {
        id: `app:${app.id}` as const,
        icon: Blocks,
        logo: app.icon,
        label: app.name,
        visible: app.preset
          ? !hidden.includes(app.preset)
          : pinned.includes(app.publisher + ':' + app.id),
        preference: app.preset,
        pin: app.publisher + ':' + app.id,
      },
    ];
  });
  return [...builtin, ...external];
}
export function useVisibleNavEntries() {
  return useNavigationEntries().filter((entry) => entry.visible);
}
