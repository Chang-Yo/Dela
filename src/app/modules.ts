import type { ModuleDefinition } from './module';
import { automationModule } from '../modules/automation';
import { chatModule } from '../modules/chat';
import { mailModule } from '../modules/mail';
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
import { canvasModule } from '../sjtu/canvas';
import { classroomModule } from '../sjtu/classroom';
import { jwcModule } from '../sjtu/jwc';
import { shuiyuanModule } from '../sjtu/shuiyuan';
import { timetableModule } from '../sjtu/timetable';
import { shsmuGradeModule } from '../shsmu/grade';
import { shsmuJwcModule } from '../shsmu/jwc';
import { shsmuPortalModule } from '../shsmu/portal';
import { shsmuTimetableModule } from '../shsmu/timetable';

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
  canvasModule,
  shuiyuanModule,
  classroomModule,
  timetableModule,
  jwcModule,
  shsmuTimetableModule,
  shsmuJwcModule,
  shsmuGradeModule,
  shsmuPortalModule,
];
