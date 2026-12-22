import type { ViewDefinition } from '../../../../../../host/module';
import { SectionHeader } from './SectionHeader';
import { SystemNotifications } from './SystemNotifications';

export function NotificationsSection({ views }: { views: ViewDefinition[] }) {
  return (
    <div className="grid gap-10">
      <SectionHeader title="通知" />
      <SystemNotifications views={views} />
    </div>
  );
}
