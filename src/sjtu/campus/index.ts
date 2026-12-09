import { defineModule } from '../../app/module';
import { getCampusSession } from './main/session';

export const campusModule = defineModule({
  id: 'campus',
  async migrateFiles() {
    try {
      await getCampusSession();
      return [];
    } catch (error) {
      return [`校园登录信息迁移失败：${error instanceof Error ? error.message : String(error)}`];
    }
  },
});

// 校园统一身份认证会话：课表、课堂视频、水源共用同一个登录态。
export {
  CampusAuthError,
  campusRequest,
  createCampusLoginWindow,
  flushCampusSession,
  getCampusSession,
  hiddenCampusLogin,
  openCampusLoginWindow,
} from './main/session';
