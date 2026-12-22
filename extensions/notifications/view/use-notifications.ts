import { useQuery } from '@tanstack/react-query';
import type { Navigate } from '../../../host/module';
import { createClient, errorMessage } from '@dela-agent/platform/contract';
import { showToast } from '@dela-internal/components/toaster';
import { notificationsContract, type NotificationItem, type NotificationTarget } from '../contract';

export const notificationsClient = createClient(notificationsContract, window.dela?.bridge);

export function notifyFailure(reason: unknown): void {
  showToast({ variant: 'error', title: '通知操作失败', description: errorMessage(reason) });
}

// 暂停到期不会有推送，按分钟重读，铃铛无需等待下一次刷新即可恢复。
export function useNotificationState() {
  return useQuery({
    queryKey: ['notifications', 'state'],
    queryFn: () => notificationsClient.state(),
    refetchInterval: 60_000,
  });
}

export function snoozeUntil(kind: '30m' | '1h' | 'tomorrow'): string {
  const until = new Date();
  if (kind === '30m') until.setMinutes(until.getMinutes() + 30);
  else if (kind === '1h') until.setHours(until.getHours() + 1);
  else {
    until.setDate(until.getDate() + 1);
    until.setHours(9, 0, 0, 0);
  }
  return until.toISOString();
}

export function openTarget(target: NotificationTarget, navigate: Navigate): boolean {
  if (!('url' in target)) return navigate(target);
  window.open(target.url);
  return true;
}

export function openNotification(
  item: Pick<NotificationItem, 'id' | 'target' | 'readAt'>,
  navigate: Navigate,
): void {
  if (openTarget(item.target, navigate) && !item.readAt)
    void notificationsClient.markRead(item.id).catch(notifyFailure);
}
