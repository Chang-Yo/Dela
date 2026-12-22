import { implement } from '@dela-agent/platform/contract';
import { defineModule, type InnerHost } from '../../host/module';
import {
  markAllMessagesRead,
  markMessageRead,
  refreshMessages,
  registerNotificationCenter,
} from '../../host/messages';
import { notificationsContract } from './contract';
import { notificationState, publish } from './main/store';
import {
  messageAlertsEnabled,
  setMessageAlerts,
  setNotificationSnooze,
  showMessageNotice,
  snoozedUntil,
} from './main/system';

export default function notificationsModule({
  registerSettingsSearch,
}: Pick<InnerHost, 'registerSettingsSearch'>) {
  return defineModule({
    id: 'notification-center',
    ipc: implement(notificationsContract, {
      state: notificationState,
      refresh: async () => {
        await refreshMessages(true);
        return publish();
      },
      markRead: async (id) => {
        await markMessageRead(id);
        return publish();
      },
      markAllRead: async (sources) => {
        await markAllMessagesRead(sources);
        return publish();
      },
      setSnooze: (until) => {
        setNotificationSnooze(until);
        return publish();
      },
      messageAlerts: messageAlertsEnabled,
      setMessageAlerts,
    }),
    register() {
      registerNotificationCenter({
        changed: publish,
        show: showMessageNotice,
        snoozed: () => snoozedUntil() !== null,
      });
      registerSettingsSearch({
        id: 'message-alerts',
        section: 'notifications',
        title: '新消息提醒',
        keywords: ['通知', '提醒', '消息', '弹窗', '桌面通知', 'notify'],
      });
      registerSettingsSearch({
        id: 'snooze',
        section: 'notifications',
        title: '暂停通知',
        keywords: ['通知', '暂停', '免打扰', '静音', 'snooze'],
      });
    },
  });
}
