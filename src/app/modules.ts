import type { ModuleDefinition } from './module';
import { appsModule } from '../modules/apps';
import { automationModule } from '../modules/automation';
import { chatModule } from '../modules/chat';
import { notificationsModule } from '../modules/notifications';
import { onboardingModule } from '../modules/onboarding';
import { documentModule } from '../modules/document';
import { remotesModule } from '../modules/remotes';
import { searchModule } from '../modules/search';
import { settingsModule } from '../modules/settings';
import { terminalModule } from '../modules/terminal';
import { todoModule } from '../modules/todo';
import { updateModule } from '../modules/update';
import { workspaceModule } from '../modules/workspace';
import { academicsModule } from '../sjtu/academics';
import { campusModule } from '../sjtu/campus';
import { canvasModule, canvasLibraryModule } from '../sjtu/canvas';
import { jcourseModule } from '../sjtu/jcourse';
import { jwcModule } from '../sjtu/jwc';
import { mailModule } from '../sjtu/mail';
import { shuiyuanModule } from '../sjtu/shuiyuan';
import { timetableModule } from '../sjtu/timetable';
import { panModule } from '../sjtu/pan';

const libraryModules: ModuleDefinition[] = [canvasLibraryModule];
export const libraryEnabled =
  !process.argv.includes('--no-library') &&
  process.env.DELA_LIBRARY !== 'off' &&
  Object.keys(import.meta.glob('../../extensions/library/package.json', { eager: true })).length !==
    0;

export const modules: ModuleDefinition[] = [
  workspaceModule,
  documentModule,
  remotesModule,
  terminalModule,
  chatModule,
  mailModule,
  settingsModule,
  updateModule,
  onboardingModule,
  searchModule,
  todoModule,
  automationModule,
  notificationsModule,
  campusModule,
  academicsModule,
  canvasModule,
  ...(libraryEnabled ? libraryModules : []),
  shuiyuanModule,
  jcourseModule,
  timetableModule,
  jwcModule,
  panModule,
  appsModule,
];
