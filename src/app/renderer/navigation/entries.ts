import { LibraryBig } from 'lucide-react';
import { pages } from '../../views';
import { usePreferences } from '../shell/preferences';

export const sourcesEntry = { id: 'sources', label: '资料', icon: LibraryBig } as const;

export function useVisibleNavEntries() {
  const hidden = usePreferences((state) => state.hiddenNavEntries);
  return pages.nav.filter((entry) => !hidden.includes(entry.id));
}
