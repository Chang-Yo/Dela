import { implement } from '@dela-agent/platform/contract';
import { defineModule } from '../../src/app/module';
import {
  markAllMessagesRead,
  markMessageRead,
  refreshMessages,
  registerNotificationCenter,
} from '../../src/modules/messages';
import { registerSettingsSearch } from '../../src/modules/settings';
import { notificationsContract } from './contract';
import { notificationState, publish } from './main/store';
import {
  messageAlertsEnabled,
  setMessageAlerts,
  setNotificationSnooze,
  showMessageNotice,
  snoozedUntil,
} from './main/system';

export const notificationsModule = defineModule({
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

export default notificationsModule;
