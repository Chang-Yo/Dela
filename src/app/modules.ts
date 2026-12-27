import type { ModuleDefinition } from './module';
import { automationModule } from '../modules/automation';
import { browserModule } from '../modules/browser';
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
import { canvasModule } from '../sjtu/canvas';
import { classroomModule } from '../sjtu/classroom';
import { jcourseModule } from '../sjtu/jcourse';
import { jwcModule } from '../sjtu/jwc';
import { mailModule } from '../sjtu/mail';
import { shuiyuanModule } from '../sjtu/shuiyuan';
import { timetableModule } from '../sjtu/timetable';
import { panModule } from '../sjtu/pan';
import { websiteTrackerModule } from '../sjtu/website-tracker';

export const modules: ModuleDefinition[] = [
  workspaceModule,
  documentModule,
  remotesModule,
  terminalModule,
  browserModule,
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
  shuiyuanModule,
  classroomModule,
  jcourseModule,
  timetableModule,
  jwcModule,
  panModule,
  websiteTrackerModule,
];
