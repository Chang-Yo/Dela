import type { BuiltinSkill } from '../../../../core/capabilities/skills';
import skill from './skill/SKILL.md?raw';
export const mailSkill: BuiltinSkill = {
  name: 'mail',
  settingsDescription: '邮箱：搜索邮件、读正文与附件、准备邮件草稿',
  files: [
    { path: 'SKILL.md', content: skill },
    { path: 'scripts/run.cjs', bundled: 'mail/scripts/run.cjs' },
  ],
};
