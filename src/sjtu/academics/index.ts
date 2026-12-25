import { defineModule } from '../../app/module';
import { registerBuiltinSkill } from '../../core/capabilities/skills';
import skill from './main/agent/skill/SKILL.md?raw';

export const academicsModule = defineModule({
  id: 'academics',
  register() {
    registerBuiltinSkill({
      name: 'academics',
      settingsDescription:
        '成绩与学业：查询个人成绩、GPA 和排名、修业进度、培养计划与课程对照。查询结果会随对话发送给模型服务商。',
      files: [
        { path: 'SKILL.md', content: skill },
        { path: 'scripts/run.cjs', bundled: 'academics/scripts/run.cjs' },
      ],
    });
  },
});
