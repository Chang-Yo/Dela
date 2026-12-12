import type { BuiltinSkill } from '../../../../core/capabilities/skills';
import skill from './skill/SKILL.md?raw';

export const timetableSkill: BuiltinSkill = {
  name: 'curriculum',
  settingsDescription: '课表：查询从教学信息服务网同步的课程安排',
  files: [
    { path: 'SKILL.md', content: skill },
    { path: 'scripts/run.cjs', bundled: 'timetable/scripts/run.cjs' },
  ],
};
