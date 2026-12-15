import type { BuiltinSkill } from '../../../../core/capabilities/skills';
import skill from './skill/SKILL.md?raw';

export const timetableSkill: BuiltinSkill = {
  name: 'curriculum',
  settingsDescription: '课表与考试：查本地课表、当前和历史学期的个人课表、周课表与考试安排',
  files: [
    { path: 'SKILL.md', content: skill },
    { path: 'scripts/run.cjs', bundled: 'timetable/scripts/run.cjs' },
  ],
};
