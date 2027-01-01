import { SettingRow, SettingsGroup } from '../../settings/view';
import { MagpieInstallButton, MagpieInstallStatus, useMagpieInstall } from './magpie-install';

export function MagpieControl() {
  const magpie = useMagpieInstall();

  return (
    <div className="grid gap-2">
      <SettingsGroup settingId="magpie">
        <SettingRow
          description="由 magpie 统一管理 Dela 的模型、MCP 服务器和 Skills。"
          settingId="magpie-plugin"
          title="magpie 插件"
        >
          <MagpieInstallButton install={magpie} />
        </SettingRow>
      </SettingsGroup>
      <MagpieInstallStatus install={magpie} />
    </div>
  );
}
