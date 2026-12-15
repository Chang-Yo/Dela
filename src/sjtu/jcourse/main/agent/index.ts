import type { BuiltinSkill } from '../../../../core/capabilities/skills';
import skill from './skill/SKILL.md?raw';

export const jcourseSkill: BuiltinSkill = {
  name: 'jcourse',
  settingsDescription:
    '课程与选课：查教务网开课、课表安排、教学大纲和教材。连接选课社区后可查教师与评价、管理关注和选课记录、发布评价与投票',
  files: [
    { path: 'SKILL.md', content: skill },
    { path: 'scripts/run.cjs', bundled: 'jcourse/scripts/run.cjs' },
  ],
};
