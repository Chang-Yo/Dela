import { type ReactNode, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '@dela-agent/platform/contract';
import { showToast } from '@dela-internal/components/toaster';
import type { ViewDefinition } from '../../../../../../host/module';
import { ErrorText } from '@kynthos/ui/ErrorText';
import { Switch } from '@kynthos/ui/Switch';
import { SettingRow } from '@dela-internal/components/setting-row';
import { SettingsGroup } from '@dela-internal/components/settings-group';
import { settingsClient } from './client';

function TaskSettings({ children }: { children: ReactNode }) {
  return (
    <SettingsGroup settingId="system-notifications" title="系统通知">
      {children}
    </SettingsGroup>
  );
}

export function SystemNotifications({ views }: { views: ViewDefinition[] }) {
  const Group =
    views.find((view) => view.settings?.notifications)?.settings?.notifications ?? TaskSettings;
  const queryClient = useQueryClient();
  const taskQuery = useQuery({
    queryKey: ['settings', 'taskNotifications'],
    queryFn: () => settingsClient.taskNotifications(),
    enabled: Boolean(window.dela),
  });
  const task = taskQuery.data;
  const [busy, setBusy] = useState(false);

  const toggleTask = async (key: 'completed' | 'failed', next: boolean) => {
    if (busy || task === undefined) return;
    setBusy(true);
    const previous = task;
    queryClient.setQueryData(['settings', 'taskNotifications'], { ...task, [key]: next });
    const save = async () => {
      const saved = window.dela
        ? await settingsClient.setTaskNotifications({ ...task, [key]: next })
        : { ...task, [key]: next };
      queryClient.setQueryData(['settings', 'taskNotifications'], saved);
    };
    try {
      await save();
    } catch (cause) {
      queryClient.setQueryData(['settings', 'taskNotifications'], previous);
      showToast({ variant: 'error', title: '保存失败', description: errorMessage(cause) });
    }
    setBusy(false);
  };

  return (
    <div className="grid gap-2">
      <Group>
        <SettingRow settingId="notify-run-failed" title="任务失败时提醒">
          <Switch
            checked={task?.failed ?? true}
            disabled={task === undefined || busy}
            aria-label="任务失败时提醒"
            onCheckedChange={(next) => void toggleTask('failed', next)}
          />
        </SettingRow>
        <SettingRow settingId="notify-run-completed" title="任务完成时提醒">
          <Switch
            checked={task?.completed ?? false}
            disabled={task === undefined || busy}
            aria-label="任务完成时提醒"
            onCheckedChange={(next) => void toggleTask('completed', next)}
          />
        </SettingRow>
      </Group>
      {taskQuery.error && <ErrorText>{errorMessage(taskQuery.error)}</ErrorText>}
    </div>
  );
}
