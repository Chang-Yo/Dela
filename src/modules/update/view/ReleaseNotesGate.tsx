import { lazy, useState } from 'react';
import { hasPendingReleaseNotes } from './pending';

const LazyReleaseNotesDialog = lazy(() =>
  import('./ReleaseNotesDialog').then((module) => ({ default: module.ReleaseNotesDialog })),
);

export const ReleaseDemos = lazy(() =>
  import('./ReleaseNotesDialog').then((module) => ({ default: module.ReleaseDemos })),
);

export function ReleaseNotesDialog() {
  const [pending] = useState(() =>
    Boolean(window.dela && hasPendingReleaseNotes(window.dela.version)),
  );
  return pending ? <LazyReleaseNotesDialog /> : null;
}
