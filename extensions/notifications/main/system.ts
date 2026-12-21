import { emit, hostPorts } from '@dela-agent/platform/ports';
import { notificationsContract, type NotificationTarget } from '../contract';

const NOTIFICATIONS_SNOOZE_KEY = 'notifications-snoozed-until';
// '0' 关闭（只停桌面弹窗，应用内通知列表不受影响），缺省视为开启。
const MESSAGE_ALERTS_KEY = 'notifications-message-alerts';

function setting(key: string): string | undefined {
  return (
    hostPorts()
      .database()
      .prepare('SELECT value FROM workspace_settings WHERE key = ?')
      .get(key) as { value?: string } | undefined
  )?.value;
}

export function snoozedUntil(): string | null {
  const until = setting(NOTIFICATIONS_SNOOZE_KEY);
  return until && Date.parse(until) > Date.now() ? until : null;
}

export function setNotificationSnooze(until: string | null): void {
  const db = hostPorts().database();
  if (until === null)
    db.prepare('DELETE FROM workspace_settings WHERE key = ?').run(NOTIFICATIONS_SNOOZE_KEY);
  else
    db.prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)').run(
      NOTIFICATIONS_SNOOZE_KEY,
      until,
    );
}

export function messageAlertsEnabled(): boolean {
  return setting(MESSAGE_ALERTS_KEY) !== '0';
}

export function setMessageAlerts(enabled: boolean): boolean {
  hostPorts()
    .database()
    .prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)')
    .run(MESSAGE_ALERTS_KEY, enabled ? '1' : '0');
  return enabled;
}

export function showMessageNotice(
  id: string,
  title: string,
  body: string,
  target: NotificationTarget,
): void {
  if (snoozedUntil() || !messageAlertsEnabled()) return;
  hostPorts().notifier.show(title, body, () => emit(notificationsContract, 'open', { id, target }));
}
