// 通知中心的渲染端出口：页面由清单汇总各模块的来源后生成，铃铛计数给外壳用。
import { lazy } from 'react';
import { defineView, type NoticeKind } from '../../../app/module';
import { subscribe } from '../../../core/protocol/contract';
import { notificationsContract } from '../contract';
import { openNotification } from './use-notifications';

export {
  notificationsClient,
  useNotificationCounts,
  useNotificationState,
} from './use-notifications';

export function notificationsView(kinds: Record<string, NoticeKind>) {
  const Page = lazy(() =>
    import('./NotificationsView').then((module) => ({ default: module.notificationsPage(kinds) })),
  );
  return defineView({
    pages: { notifications: { component: Page } },
    start(navigate) {
      // 主进程已唤起并聚焦窗口，这里沿用通知列表的跳转与已读。
      subscribe(notificationsContract, window.dela?.bridge, 'open', ({ id, target }) =>
        openNotification({ id, target, readAt: null }, navigate),
      );
    },
  });
}
