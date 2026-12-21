import { registerResourceResolver } from '@dela/harness/resources';
import { defineModule } from '../../app/module';
import { registerVideoTicket } from '../campus';
import { classroomLoginUrl } from './main/api';
import { loadCanvasToken, migrateCanvasToken } from './main/credentials';
import { registerBuiltinSkill } from '@dela/harness/skills';
import { registerContextDirectory } from '@dela/harness/context-directories';
import { registerSecretLabel } from '@dela/platform/ports';
import { implement } from '@dela/platform/contract';
import { registerNoticeSource } from '../../modules/notifications';
import { registerPreviewHost, upgradeProjectFiles } from '../../modules/workspace';
import { registerSearchProvider } from '../../modules/search';
import { registerSettingsSearch } from '../../modules/settings';
import { registerTaskSource } from '../../modules/todo';
import { canvasContract } from './contract';
import { canvasSchema } from './data/schema';
import {
  connectCanvas,
  disconnectCanvas,
  downloadSource,
  exportCourseFiles,
  openCanvasLink,
  refreshCanvasTrees,
  watchExternalCanvasWrites,
  revealSource,
} from './main/actions';
import { canvasSkill } from './main/agent';
import {
  archiveCanvasCourse,
  cachedCourseFiles,
  coursesDirectory,
  getCanvasState,
  readCanvasSource,
  syncCanvasCourse,
  syncCanvasCourses,
} from './main/api';
import { canvasNoticeSource } from './main/notice-source';
import {
  canvasResourceResolver,
  exportCanvasSource,
  handleCanvasPreviewRequest,
} from './main/resources';
import { courseFileSearch } from './main/search';
import { canvasTaskSource } from './main/todo-source';

// 课件目录树只拉清单不下载文件，每小时同步一次足够。
const TREE_REFRESH_MS = 60 * 60_000;

function syncTrees() {
  void refreshCanvasTrees().catch((error: unknown) =>
    console.error('Canvas tree sync failed', error),
  );
}

export const canvasModule = defineModule({
  id: 'canvas',
  schema: canvasSchema,
  async migrateFiles() {
    try {
      migrateCanvasToken();
    } catch (error) {
      return [`Canvas 凭据迁移失败：${error instanceof Error ? error.message : String(error)}`];
    }
    return upgradeProjectFiles({
      prefix: 'canvas-',
      write: (id, parent) => exportCanvasSource(id, parent),
    });
  },
  ipc: implement(canvasContract, {
    state: getCanvasState,
    preview: readCanvasSource,
    exportToProject: ({ sourceId, parentId }) => exportCanvasSource(sourceId, parentId),
    connect: connectCanvas,
    disconnect: disconnectCanvas,
    syncCourses: syncCanvasCourses,
    syncCourse: syncCanvasCourse,
    archiveCourse: ({ id, archived }) => archiveCanvasCourse(id, archived),
    download: downloadSource,
    reveal: revealSource,
    cachedFiles: cachedCourseFiles,
    exportCourseFiles,
  }),
  register() {
    registerVideoTicket(async () => (loadCanvasToken() ? classroomLoginUrl() : null));
    registerSettingsSearch({
      id: 'canvas',
      section: 'connections',
      title: 'Canvas Access Token',
      keywords: ['连接', '更换', '断开', 'canvas', '令牌', 'token', '课程', '作业'],
    });
    registerSecretLabel('canvas-token', 'Canvas 凭据');
    registerBuiltinSkill(canvasSkill);
    registerContextDirectory({
      id: 'canvas',
      label: 'Canvas course materials',
      directory: coursesDirectory,
    });
    registerSearchProvider(courseFileSearch);
    registerTaskSource(canvasTaskSource);
    registerNoticeSource(canvasNoticeSource);
    registerResourceResolver('canvas', canvasResourceResolver);
    registerPreviewHost('canvas', handleCanvasPreviewRequest);
  },
  start() {
    syncTrees();
    const timer = setInterval(syncTrees, TREE_REFRESH_MS);
    const stopWatching = watchExternalCanvasWrites();
    return () => {
      clearInterval(timer);
      stopWatching();
    };
  },
  openLink: openCanvasLink,
});

export { loadCanvasToken } from './main/credentials';

export { exportCanvasSource } from './main/resources';
