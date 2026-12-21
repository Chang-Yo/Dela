import { retireClassroomScript } from './main/retire-classroom';
import { registerVideoConnection } from './main/video';
import { registerAppPreset, revokeConnections } from '../../modules/apps';
export { registerVideoTicket } from './main/video';
import type { WebContents } from 'electron';
import { defineModule } from '../../app/module';
import { hostPorts } from '@dela/platform/ports';
import { implement } from '@dela/platform/contract';
import { registerSettingsSearch } from '../../modules/settings';
import { campusContract } from './contract';
import { clearCampusSession, getCampusSession, hasCampusCookies } from './main/session';
import { loginViaTeachingSite } from './main/teaching';

export const campusModule = defineModule({
  id: 'campus',
  ipc: implement(campusContract, {
    hasCookies: hasCampusCookies,
    login: () => loginViaTeachingSite(hostPorts().workspaceClient() as WebContents),
    logout: async () => {
      revokeConnections('sjtu.campus');
      await clearCampusSession();
    },
  }),
  register() {
    registerVideoConnection();
    registerAppPreset(
      'sjtu.classroom',
      'ec1f2d68236007ed3487d7f1747ea0eb25190e2ee48e5789b6e88932e9a6f077',
      'classroom',
    );
    registerSettingsSearch({
      id: 'campus',
      section: 'connections',
      title: '校园登录（jAccount）',
      keywords: [
        '教学信息服务网',
        '教务',
        '课表',
        'timetable',
        '课程表',
        'jaccount',
        '登录',
        '退出',
        'cookie',
        '会话',
        '课堂视频',
        '云盘',
      ],
    });
  },
  async migrateFiles() {
    try {
      await getCampusSession();
      return retireClassroomScript();
    } catch (error) {
      return [`校园数据迁移失败：${error instanceof Error ? error.message : String(error)}`];
    }
  },
});

export { requestTeachingSchedule } from './main/teaching';

// 水源只在打开授权页时复用校园会话，绑定后的请求用独立密钥。
export {
  CampusAuthError,
  campusRequest,
  createCampusLoginWindow,
  flushCampusSession,
  getCampusSession,
  hiddenCampusLogin,
  openCampusLoginWindow,
} from './main/session';
