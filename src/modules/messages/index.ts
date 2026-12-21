import { defineModule } from '../../app/module';
import { notificationsSchema } from './data/schema';
import { startMessages } from './main/store';

export {
  markAllMessagesRead,
  markMessageRead,
  readMessages,
  refreshMessages,
  registerNotificationCenter,
  systemNotifyToast,
  deleteNotifications,
  existingNotifications,
  hasNotificationBaseline,
  onNotificationArrival,
  insertNotificationIfAbsent,
  markNotificationsRead,
  publishNotificationState,
  registerNoticeSource,
  saveNotificationRefresh,
  setNotificationsRead,
  storedNotice,
  storedNotifications,
  systemNotifyItem,
  upsertNotification,
  type NoticeLink,
  type NoticeSource,
  type StoredNotice,
} from './main/store';

// 沿用现有数据库迁移记录，移走通知中心不会清空消息来源的缓存。
export const messagesModule = defineModule({
  id: 'notifications',
  schema: notificationsSchema,
  start: startMessages,
});
