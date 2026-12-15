// 课表：从教学信息网同步个人课表，只读；个人安排归待办。
import { defineModule } from '../../app/module';
import { registerBuiltinSkill } from '../../core/capabilities/skills';
import { implement } from '../../core/protocol/contract';
import { currentSemester } from '../campus/contract';
import { timetableContract } from './contract';
import { timetableSchema } from './data/schema';
import { timetableSkill } from './main/agent';
import { getTimetableState, listLessons, setSemesterStart, syncTimetable } from './main/api';

export const timetableModule = defineModule({
  id: 'timetable',
  schema: timetableSchema,
  ipc: implement(timetableContract, {
    state: getTimetableState,
    lessons: (semester = currentSemester()) => listLessons(semester),
    setSemesterStart: ({ semester, value }) => setSemesterStart(semester, value),
    sync: (semester = currentSemester()) => syncTimetable(semester),
  }),
  register() {
    registerBuiltinSkill(timetableSkill);
  },
});
