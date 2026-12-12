import type { BuiltinSkill } from '../../../../core/capabilities/skills';
import skill from './skill/SKILL.md?raw';

export const canvasSkill: BuiltinSkill = {
  name: 'canvas',
  settingsDescription: 'Canvas 课程平台：课程与资料检索、作业要求阅读、把课件与资料关联进项目',
  files: [
    { path: 'SKILL.md', content: skill },
    { path: 'scripts/run.cjs', bundled: 'canvas/scripts/run.cjs' },
  ],
};
