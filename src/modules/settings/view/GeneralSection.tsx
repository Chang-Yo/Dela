import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../../ui/button';
import { InfoTip } from '../../../ui/info-tip';
import { Switch } from '../../../ui/switch';
import { FeedbackDialog } from './FeedbackDialog';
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
  const [feedbackOpen, setFeedbackOpen] = useState(false);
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
  const openWithMenu = useQuery({
    queryKey: ['settings', 'openWithMenu'],
    queryFn: () => settingsClient.openWithMenu(),
    enabled: Boolean(window.dela),
  });
  const updateOpenWithMenu = useMutation({
    mutationFn: (enabled: boolean) => settingsClient.setOpenWithMenu(enabled),
    onSuccess: (value) => {
      queryClient.setQueryData(['settings', 'openWithMenu'], value);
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
        <SettingsGroup title="系统集成">
          <SettingRow
            settingId="open-with-menu"
            title="在 Dela 中打开"
            description={
              openWithMenu.data?.available === false
                ? '仅 Windows 安装版可用。'
                : '在资源管理器中右键文件或文件夹时可选择 Dela。'
            }
          >
            <Switch
              aria-label="在 Dela 中打开"
              checked={openWithMenu.data?.enabled ?? false}
              disabled={!openWithMenu.data?.available || updateOpenWithMenu.isPending}
              onCheckedChange={(next) => updateOpenWithMenu.mutate(next)}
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
                {usage.data?.available === false
                  ? '此版本不上报统计。'
                  : '每天首次使用时向官网发送日期和当天的随机编号。'}
              </InfoTip>
            </span>
          }
          description={usage.isError && '读取失败'}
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
      <SettingsGroup>
        <SettingRow settingId="feedback" title="反馈">
          <Button size="sm" variant="secondary" onClick={() => setFeedbackOpen(true)}>
            提交反馈建议
          </Button>
        </SettingRow>
      </SettingsGroup>
      {feedbackOpen && <FeedbackDialog onClose={() => setFeedbackOpen(false)} />}
    </div>
  );
}
