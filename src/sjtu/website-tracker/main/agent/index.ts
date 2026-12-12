import type { BuiltinSkill } from '../../../../core/capabilities/skills';
import skill from './skill/SKILL.md?raw';

export const websiteTrackerSkill: BuiltinSkill = {
  name: 'website-tracker',
  settingsDescription: '官网追踪：查询已订阅高校官网的公告摘要、变更明细与正文原文',
  files: [
    { path: 'SKILL.md', content: skill },
    { path: 'scripts/run.cjs', bundled: 'website-tracker/scripts/run.cjs' },
  ],
};
