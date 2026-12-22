import { type ReactNode, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BellOff } from 'lucide-react';
import { notificationsClient, snoozeUntil, useNotificationState } from './use-notifications';
import { Button } from '@kynthos/ui/Button';
import { Switch } from '@kynthos/ui/Switch';
import { SettingRow } from '@dela-internal/components/setting-row';
import { SettingsGroup } from '@dela-internal/components/settings-group';
import { showToast } from '@dela-internal/components/toaster';
import { ErrorText } from '@kynthos/ui/ErrorText';
import { errorMessage } from '@dela-agent/platform/contract';

export function MessageSettings({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  // 未读到当前状态（data 为 undefined）时开关保持禁用，避免闪烁出错误的默认值。
  const messageAlertsQuery = useQuery({
    queryKey: ['notifications', 'messageAlerts'],
    queryFn: () => notificationsClient.messageAlerts(),
    enabled: Boolean(window.dela),
  });
  const messageAlerts = messageAlertsQuery.data;
  const loadError = messageAlertsQuery.error;
  const snoozedUntil = useNotificationState().data?.snoozedUntil ?? null;
  const [busy, setBusy] = useState(false);

  // 浏览器预览没有 preload，只维护选择态；桌面端经主进程持久化。
  const toggleMessageAlerts = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    const previous = messageAlerts;
    queryClient.setQueryData(['notifications', 'messageAlerts'], next);
    const save = async () => {
      queryClient.setQueryData(
        ['notifications', 'messageAlerts'],
        window.dela ? await notificationsClient.setMessageAlerts(next) : next,
      );
    };
    try {
      await save();
    } catch (cause) {
      queryClient.setQueryData(['notifications', 'messageAlerts'], previous);
      showToast({ variant: 'error', title: '保存失败', description: errorMessage(cause) });
    }
    setBusy(false);
  };

  const changeSnooze = async (until: string | null) => {
    if (!window.dela) return;
    setBusy(true);
    const failureTitle = until === null ? '恢复通知失败' : '暂停通知失败';
    try {
      await notificationsClient.setSnooze(until);
    } catch (cause) {
      showToast({
        variant: 'error',
        title: failureTitle,
        description: errorMessage(cause),
      });
    }
    setBusy(false);
  };

  return (
    <div className="grid gap-2">
      <SettingsGroup
        description="关闭只停用桌面弹窗，通知中心仍会收集。"
        settingId="system-notifications"
        title="系统通知"
      >
        <SettingRow settingId="message-alerts" title="新消息提醒">
          <Switch
            checked={messageAlerts ?? true}
            disabled={messageAlerts === undefined || busy}
            aria-label="新消息提醒"
            onCheckedChange={(next) => void toggleMessageAlerts(next)}
          />
        </SettingRow>
        {children}
        <SettingRow
          description={
            snoozedUntil ? (
              <span role="status">已暂停至 {new Date(snoozedUntil).toLocaleString('zh-CN')}</span>
            ) : undefined
          }
          settingId="snooze"
          title="暂停通知"
        >
          <div className="flex flex-wrap items-center gap-2">
            {window.dela ? (
              <>
                <Button
                  disabled={busy}
                  onClick={() => void changeSnooze(snoozeUntil('30m'))}
                  size="sm"
                  variant="secondary"
                >
                  30 分钟
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => void changeSnooze(snoozeUntil('1h'))}
                  size="sm"
                  variant="secondary"
                >
                  1 小时
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => void changeSnooze(snoozeUntil('tomorrow'))}
                  size="sm"
                  variant="secondary"
                >
                  明早 9 点
                </Button>
                {snoozedUntil ? (
                  <Button
                    disabled={busy}
                    onClick={() => void changeSnooze(null)}
                    size="sm"
                    variant="ghost"
                  >
                    <BellOff />
                    恢复通知
                  </Button>
                ) : null}
              </>
            ) : (
              <span className="text-xs text-ink-3">暂停状态仅在桌面端可用。</span>
            )}
          </div>
        </SettingRow>
      </SettingsGroup>
      {loadError && <ErrorText>{errorMessage(loadError)}</ErrorText>}
    </div>
  );
}
