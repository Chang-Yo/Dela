import type { Notices } from '../../../host/inner-views';
import { defineView } from '../../../host/module';
import { subscribe } from '@dela-agent/platform/contract';
import { notificationsContract } from '../contract';
import { NotificationButton, notificationsPage } from './NotificationsView';
import { MessageSettings } from './MessageSettings';
import { openNotification } from './use-notifications';

export function notificationsView(Notices: Notices) {
  return defineView({
    navAction: NotificationButton,
    noticeCenter: { page: 'notifications' },
    settings: { notifications: MessageSettings },
    pages: { notifications: { component: notificationsPage(Notices) } },
    start(navigate) {
      // 主进程已唤起并聚焦窗口，这里沿用通知列表的跳转与已读。
      subscribe(notificationsContract, window.dela?.bridge, 'open', ({ id, target }) =>
        openNotification({ id, target, readAt: null }, navigate),
      );
    },
  });
}
