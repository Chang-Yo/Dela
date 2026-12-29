import { Suspense } from 'react';
import { ReleaseDemos } from '../../update/view';
import { settingsSectionLabels } from '../contract';
import { SectionHeader } from './SectionHeader';

export function DemosSection() {
  return (
    <div className="grid gap-10" data-setting-id="demos">
      <SectionHeader title={settingsSectionLabels.demos} />
      <Suspense fallback={null}>
        <ReleaseDemos />
      </Suspense>
    </div>
  );
}
