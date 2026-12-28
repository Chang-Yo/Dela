import type { ReactNode } from 'react';
import type { ViewDefinition } from '../../../app/module';
import { CacheUsage } from './CacheUsage';
import { SectionHeader } from './SectionHeader';
import { SettingsGroup } from './SettingsGroup';

export function StorageSection({ extra, views }: { extra?: ReactNode; views: ViewDefinition[] }) {
  const syncEntries = views.flatMap(({ settings }, index) => {
    const Storage = settings?.storage;
    return Storage ? [<Storage key={index} />] : [];
  });

  return (
    <div className="grid gap-10" data-setting-id="workspaceStorage">
      <SectionHeader title="项目与数据" />
      {extra && <SettingsGroup title="工作区">{extra}</SettingsGroup>}
      {syncEntries.length > 0 && <SettingsGroup title="云盘同步">{syncEntries}</SettingsGroup>}
      <CacheUsage />
    </div>
  );
}
