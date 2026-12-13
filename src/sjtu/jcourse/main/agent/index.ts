import type { BuiltinSkill } from '../../../../core/capabilities/skills';
import { hasCredential } from '../../../../core/data/credentials';
import { jcourseCredential } from '../api';
import skill from './skill/SKILL.md?raw';

export const jcourseSkill: BuiltinSkill = {
  name: 'jcourse',
  available: () => hasCredential(jcourseCredential),
  settingsDescription: '选课社区：查询课程与教师、比较评价、管理关注和选课记录、发布评价与投票',
  files: [
    { path: 'SKILL.md', content: skill },
    { path: 'scripts/run.cjs', bundled: 'jcourse/scripts/run.cjs' },
  ],
};
