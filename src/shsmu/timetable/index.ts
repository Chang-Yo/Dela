import type { WebContents } from 'electron';
import { defineModule } from '../../app/module';
import { registerCommandDomain } from '../../core/capabilities/commands';
import { hostPorts } from '../../core/ports';
import { implement } from '../../core/protocol/contract';
import { registerSettingsSearch } from '../../modules/settings';
import { shsmuTimetableContract } from './contract';
import { shsmuTimetableDomain } from './main/agent';
import { shsmuTimetableSchema } from './data/schema';
import {
  connectShsmu,
  disconnectShsmu,
  getShsmuTimetableState,
  listShsmuLessons,
  setShsmuSemesterStart,
  syncShsmuTimetable,
} from './main/api';

export const shsmuTimetableModule = defineModule({
  id: 'shsmu-timetable',
  schema: shsmuTimetableSchema,
  ipc: implement(shsmuTimetableContract, {
    state: (input) => getShsmuTimetableState(input),
    lessons: (input) => listShsmuLessons(input),
    sync: (input) => syncShsmuTimetable(input),
    connect: () => connectShsmu(hostPorts().workspaceClient() as WebContents),
    setSemesterStart: (input) => setShsmuSemesterStart(input),
    disconnect: () => disconnectShsmu(),
  }),
  register() {
    registerSettingsSearch({
      id: 'shsmu-timetable',
      section: 'connections',
      title: '交医教学信息系统',
      keywords: ['连接', '交医', '医学院', '课表', 'shsmu', '课程表', '教学日历'],
    });
    registerCommandDomain(shsmuTimetableDomain);
  },
});
