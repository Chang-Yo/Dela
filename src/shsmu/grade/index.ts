import type { WebContents } from 'electron';
import { defineModule } from '../../app/module';
import { hostPorts } from '../../core/ports';
import { implement } from '../../core/protocol/contract';
import { registerSettingsSearch } from '../../modules/settings';
import { shsmuGradeContract } from './contract';
import { shsmuGradeSchema } from './data/schema';
import { connectShsmuGrades, getShsmuGradeReport, syncShsmuGrades } from './main/api';

export const shsmuGradeModule = defineModule({
  id: 'shsmu-grade',
  schema: shsmuGradeSchema,
  ipc: implement(shsmuGradeContract, {
    report: (input) => getShsmuGradeReport(input),
    sync: (input) => syncShsmuGrades(input),
    connect: () => connectShsmuGrades(hostPorts().workspaceClient() as WebContents),
  }),
  register() {
    registerSettingsSearch({
      id: 'shsmu-grade',
      section: 'connections',
      title: '交医成绩',
      keywords: ['交医', '医学院', '成绩', '绩点', 'shsmu', '学分'],
    });
  },
});
