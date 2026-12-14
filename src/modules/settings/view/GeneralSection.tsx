import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { InfoTip } from '../../../ui/info-tip';
import { Switch } from '../../../ui/switch';
import { SectionHeader } from './SectionHeader';
import { SettingRow } from './SettingRow';
import { SettingsGroup } from './SettingsGroup';
import { settingsClient } from './client';
import { showToast } from '../../../ui/toast';
import { UpdateControl } from '../../update/view';
import { MagpieControl } from '../../onboarding/view';
import { errorMessage } from '../../../core/protocol/contract';

export function GeneralSection() {
  const queryClient = useQueryClient();
  // 未读到当前状态（data 为 undefined）时开关保持禁用，避免闪烁出错误的默认值。
  const openAtLogin = useQuery({
    queryKey: ['settings', 'openAtLogin'],
    queryFn: () => settingsClient.openAtLogin().catch(() => false),
    enabled: Boolean(window.dela),
  }).data;
  const [busy, setBusy] = useState(false);
  const usage = useQuery({
    queryKey: ['settings', 'usageStatistics'],
    queryFn: () => settingsClient.usageStatistics(),
    enabled: Boolean(window.dela),
  });
  const updateUsage = useMutation({
    mutationFn: (enabled: boolean) => settingsClient.setUsageStatistics(enabled),
    onSuccess: (value) => {
      queryClient.setQueryData(['settings', 'usageStatistics'], value);
    },
    onError: (cause) => {
      showToast({ variant: 'error', title: '保存失败', description: errorMessage(cause) });
    },
  });

  // 浏览器预览没有 preload，只维护选择态；桌面端经主进程持久化并同步系统启动项。
  const toggleOpenAtLogin = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    const save = async () => {
      queryClient.setQueryData(
        ['settings', 'openAtLogin'],
        window.dela ? await settingsClient.setOpenAtLogin(next) : next,
      );
    };
    try {
      await save();
    } catch (cause) {
      showToast({ variant: 'error', title: '保存失败', description: errorMessage(cause) });
    }
    setBusy(false);
  };

  return (
    <div className="grid gap-10">
      <SectionHeader title="通用" />
      <div className="grid gap-2">
        <SettingsGroup title="启动">
          <SettingRow settingId="open-at-login" title="开机自启动">
            <Switch
              checked={openAtLogin ?? false}
              disabled={openAtLogin === undefined || busy}
              aria-label="开机自启动"
              onCheckedChange={(next) => void toggleOpenAtLogin(next)}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <SettingsGroup title="隐私">
        <SettingRow
          settingId="usage-statistics"
          title={
            <span className="inline-flex items-center gap-1">
              使用统计
              <InfoTip label="使用统计说明" align="start">
                <p>
                  开启后，每天首次打开或切回主窗口时，Dela 会向
                  PostHog（欧盟）发送打开时间和本次安装的固定随机编号。
                </p>
                <p>按北京时间统计，同一编号每天只计一次。关闭后停止发送。</p>
                {usage.data?.available === false && <p>此版本不发送统计，只在本机保存你的选择。</p>}
              </InfoTip>
            </span>
          }
          description={usage.isError && '读取设置失败，请重新打开设置。'}
        >
          <Switch
            aria-label="使用统计"
            checked={usage.data?.enabled ?? false}
            disabled={!usage.data || updateUsage.isPending}
            onCheckedChange={(next) => updateUsage.mutate(next)}
          />
        </SettingRow>
      </SettingsGroup>
      <MagpieControl />
      <UpdateControl />
    </div>
  );
}
