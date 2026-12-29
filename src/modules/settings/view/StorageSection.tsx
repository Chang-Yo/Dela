import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FolderOpen } from 'lucide-react';
import type { ViewDefinition } from '../../../app/module';
import { errorMessage } from '../../../core/protocol/contract';
import { Button } from '../../../ui/button';
import { showToast } from '../../../ui/toast';
import { CacheUsage } from './CacheUsage';
import { SectionHeader } from './SectionHeader';
import { SettingRow } from './SettingRow';
import { SettingsGroup } from './SettingsGroup';
import { settingsClient } from './client';

function LogDirectoryRow() {
  const info = useQuery({
    queryKey: ['settings', 'logInfo'],
    queryFn: () => settingsClient.logInfo(),
    enabled: Boolean(window.dela),
    retry: false,
  });

  const openLogs = async () => {
    if (!window.dela) return;
    try {
      await settingsClient.openLogDirectory();
    } catch (cause) {
      showToast({ variant: 'error', title: '打开日志目录失败', description: errorMessage(cause) });
    }
  };

  const description = info.data
    ? `${info.data.channel === 'dev' ? '开发版日志' : '正式版日志'}（${info.data.level}） · ${info.data.directory}`
    : '后台记录运行与 Agent 排障日志。';

  return (
    <SettingsGroup settingId="runtime-logs">
      <SettingRow settingId="runtime-logs" title="运行日志" description={description}>
        <Button
          disabled={!window.dela}
          onClick={() => void openLogs()}
          size="sm"
          variant="secondary"
        >
          <FolderOpen />
          打开日志目录
        </Button>
      </SettingRow>
    </SettingsGroup>
  );
}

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
      <LogDirectoryRow />
    </div>
  );
}
