import type { NoticeKind } from '../../../app/module';
import { NotificationSourceSwitches } from '../../notifications/view';
import { SettingsGroup } from './SettingsGroup';
import { SectionHeader } from './SectionHeader';
import { SystemNotifications } from './SystemNotifications';

export function NotificationsSection({ kinds }: { kinds: Record<string, NoticeKind> }) {
  return (
    <div className="grid gap-10">
      <SectionHeader title="通知" />
      <SettingsGroup
        description="关闭后，通知中心不再显示该来源的消息，桌面提醒与自动化也会停止。"
        settingId="notification-sources"
        title="通知来源"
      >
        <NotificationSourceSwitches kinds={kinds} />
      </SettingsGroup>
      <SystemNotifications />
    </div>
  );
}
